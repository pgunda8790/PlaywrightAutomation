import { test, expect, Page } from '@playwright/test';
import { readExcelData } from '../excelReader';
import { DataEntryFormPage } from '../../pages/ugrad/dataEntryFormPage';
import { ContactRecordPage, getFieldValue } from '../../pages/ugrad/contactRecordPage';
import { ContactIdentity, makeContactIdentity } from './contactCreationHelper';

export interface CounselorCreationRow {
  Org: string;
  execute: string;
  TestCaseId: string;
  AttendedEvent: string;
  EmailPrefix: string;
  EmailDomain: string;
  FirstNamePrefix: string;
  LastNamePrefix: string;
  Title: string;
  OrgSearchTerm: string;
  OrgName: string;
}

// Default env-filtered (execute === 'yes' && Org === TARGET_ENV), so this
// yields the one row for whichever org this is run against.
export function getCounselorCreationRows(): CounselorCreationRow[] {
  return readExcelData('ugrad_test_data.xlsx', 'Counselor Creation') as CounselorCreationRow[];
}

// Fills every step of the Data Entry Form wizard for Type of Contact =
// "Counselor" and submits it. Returns the identity generated for this run.
export async function fillCounselorCreationForm(
  page: Page,
  form: DataEntryFormPage,
  row: CounselorCreationRow
): Promise<ContactIdentity> {
  const identity = makeContactIdentity(row);

  await test.step('Select Type of Contact="Counselor"', async () => {
    await form.selectTypeOfContact('Counselor');
    await form.clickNext();
  });

  await test.step(`Answer "Did this counselor attend an event?"="${row.AttendedEvent}"`, async () => {
    await form.selectRadioOption(row.AttendedEvent);
    await form.clickNext();
  });

  await test.step(`Fill Counselor Email="${identity.uniqueEmail}"`, async () => {
    await form.counselorEmailTextbox.fill(identity.uniqueEmail);
    await page.waitForTimeout(1000);
    await form.clickNext();
  });

  // With a guaranteed-unique email there's no ambiguity to resolve, so
  // Salesforce skips the "Email Does Not Match Existing" confirmation page
  // entirely and lands directly on First/Last Name + Verify Email.
  await test.step(`Fill Name="${identity.firstName} ${identity.lastName}" and Verify Email`, async () => {
    await form.firstNameTextbox.fill(identity.firstName);
    await page.waitForTimeout(1000);
    await form.lastNameTextbox.fill(identity.lastName);
    await page.waitForTimeout(1000);
    await form.verifyEmailTextbox.fill(identity.uniqueEmail);
    await page.waitForTimeout(1000);
    await form.clickNext();
  });

  await test.step(`Fill Title="${row.Title}" and select Organization="${row.OrgName}"`, async () => {
    if (row.Title) {
      await form.titleTextbox.fill(row.Title);
      await page.waitForTimeout(1000);
    }
    await form.searchAndSelectOrganization(row.OrgSearchTerm, row.OrgName);
    await form.clickNext();
  });

  return identity;
}

// Validation: field values on the Contact record reflect what the form
// submission should have produced. The Counselor flow collects no Source/
// demographics/majors, so it carries none of the ENSA-only fields (Lead
// Source, Source Quality, Anticipated Start Term, ...) — only the identity
// and school-lookup fields every Data Entry Form submission shares.
export async function verifyCounselorContactFields(
  contactRecord: ContactRecordPage,
  row: CounselorCreationRow,
  identity: ContactIdentity
): Promise<void> {
  const detailsText = await contactRecord.getBodyText();
  const field = (label: string) => getFieldValue(detailsText, label);

  expect(field('BU SRM ETL ID'), 'BU SRM ETL ID should follow firstname:lastname:email (lowercased)').toBe(
    `${identity.firstName}:${identity.lastName}:${identity.uniqueEmail}`.toLowerCase()
  );
  expect(field('ENSA'), 'ENSA should be unchecked — this Contact was created as Counselor, not ENSA Prospect').toBe('False');
  expect(field('Sync Contact with SFMC'), 'Sync Contact with SFMC should be checked when a Contact is created').toBe('True');
  expect(field('Title'), 'Title should match the value entered during creation').toBe(row.Title);
  expect(field('Primary Ed Institution HS Text'), 'Primary Ed Institution HS Text should match the organization selected during creation').toBe(row.OrgName);
}

// Validation: the one Affiliated Account record mirrors the organization
// selected during creation (same shape as ENSA Prospect's Affiliated
// Account check).
export async function verifyCounselorAffiliatedAccountRecord(
  contactRecord: ContactRecordPage,
  row: CounselorCreationRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Affiliated Account record', async () => {
    await contactRecord.openQuickLinkRecord('Affiliated Accounts', /hed__Affl_Accounts__r/, /^AF-\d+$/);
    await contactRecord.clickTab('Details');

    const recordText = await contactRecord.getBodyText();
    const orgDisplayName = row.OrgName.split(' (')[0];
    expect(getFieldValue(recordText, 'Organization'), 'Affiliated Account Organization should match the organization selected during creation').toBe(orgDisplayName);
    expect(getFieldValue(recordText, 'Primary'), 'Affiliated Account Primary should be checked').toBe('True');

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation: the one AI Engagement Profile record is actually linked back
// to this Contact — opens it (rather than only confirming it exists) and
// checks its own Contact lookup + Last Name mirror the identity that
// created it.
export async function verifyCounselorAIEngagementProfile(
  contactRecord: ContactRecordPage,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify AI Engagement Profile record', async () => {
    await contactRecord.openQuickLinkRecord('AI Engagement Profiles', /AI_Engagement_Profiles__r/, /^AIEP-\d+$/);
    await contactRecord.clickTab('Details');

    const recordText = await contactRecord.getBodyText();
    expect(getFieldValue(recordText, 'Contact'), 'AI Engagement Profile Contact should link back to this Contact').toBe(identity.fullName);
    expect(getFieldValue(recordText, 'Last Name'), 'AI Engagement Profile Last Name should mirror the Contact').toBe(identity.lastName);

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation: none of the ENSA-only related records exist on a Counselor
// Contact — confirmed live (every one of these came back at a (0) count),
// but that absence is only a real regression guard once it's asserted
// rather than just left unchecked. A future config change that started
// firing e.g. an Inquiry for a Counselor would otherwise pass silently.
export async function verifyCounselorHasNoEnsaOnlyRecords(
  contactRecord: ContactRecordPage
): Promise<void> {
  await test.step('Verify no Inquiry/Contact Lifecycle/Opportunity/Interaction/Enrollment History/Relationship records were created', async () => {
    for (const linkName of ['Inquiries', 'Contact Lifecycles', 'Opportunities', 'Interactions', 'Enrollment History', 'Relationships']) {
      const count = await contactRecord.getQuickLinkCount(linkName);
      expect(count, `"${linkName}" should have no records for a Counselor Contact`).toBe(0);
    }
  });
}
