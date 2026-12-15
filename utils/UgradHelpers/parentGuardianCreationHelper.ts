import { test, expect, Page } from '@playwright/test';
import { readExcelData } from '../excelReader';
import { DataEntryFormPage } from '../../pages/ugrad/dataEntryFormPage';
import { ContactRecordPage, getFieldValue } from '../../pages/ugrad/contactRecordPage';
import { ContactIdentity, makeContactIdentity } from './contactCreationHelper';

export interface ParentGuardianCreationRow {
  Org: string;
  execute: string;
  TestCaseId: string;
  AttendedEvent: string;
  EmailPrefix: string;
  EmailDomain: string;
  FirstNamePrefix: string;
  LastNamePrefix: string;
}

// Default env-filtered (execute === 'yes' && Org === TARGET_ENV), so this
// yields the one row for whichever org this is run against.
export function getParentGuardianCreationRows(): ParentGuardianCreationRow[] {
  return readExcelData('ugrad_test_data.xlsx', 'Parent Guardian Creation') as ParentGuardianCreationRow[];
}

// Fills every step of the Data Entry Form wizard for Type of Contact =
// "Parent/Guardian" and submits it. The wizard's "Student Email" step only
// narrows to a single, selectable match when it's given a real Contact's
// email — the caller is expected to have already created (or otherwise
// know) a Student Contact and pass its email + full name here (see
// createLinkedStudentContact below). Returns the identity generated for
// this run.
export async function fillParentGuardianCreationForm(
  page: Page,
  form: DataEntryFormPage,
  row: ParentGuardianCreationRow,
  studentEmail: string,
  studentFullName: string
): Promise<ContactIdentity> {
  const identity = makeContactIdentity(row);

  await test.step('Select Type of Contact="Parent/Guardian"', async () => {
    await form.selectTypeOfContact('Parent/Guardian');
    await form.clickNext();
  });

  await test.step(`Answer "Did the Parent/Guardian attend an event?"="${row.AttendedEvent}"`, async () => {
    await form.selectRadioOption(row.AttendedEvent);
    await form.clickNext();
  });

  await test.step(`Fill Parent/Guardian Email="${identity.uniqueEmail}"`, async () => {
    await form.parentGuardianEmailTextbox.fill(identity.uniqueEmail);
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

  await test.step(`Link to Student via Student Email="${studentEmail}"`, async () => {
    await form.studentEmailTextbox.fill(studentEmail);
    await page.waitForTimeout(1000);
    await form.clickNext();
    await page.waitForTimeout(2000);

    // Narrows to exactly one "Select from List of Student Contacts" option
    // (plus an "Email Does Not Match Existing Records" fallback) — the
    // Student's unique, timestamp-suffixed name is enough to match on.
    await form.selectRadioOptionContaining(studentFullName);
    await form.clickNext();
  });

  return identity;
}

// Validation: field values on the Contact record reflect what the form
// submission should have produced. The Parent/Guardian flow collects no
// Source/demographics/majors/school either, so — like Counselor — it only
// carries the identity fields every Data Entry Form submission shares.
export async function verifyParentGuardianContactFields(
  contactRecord: ContactRecordPage,
  identity: ContactIdentity
): Promise<void> {
  const detailsText = await contactRecord.getBodyText();
  const field = (label: string) => getFieldValue(detailsText, label);

  expect(field('BU SRM ETL ID'), 'BU SRM ETL ID should follow firstname:lastname:email (lowercased)').toBe(
    `${identity.firstName}:${identity.lastName}:${identity.uniqueEmail}`.toLowerCase()
  );
  expect(field('ENSA'), 'ENSA should be unchecked — this Contact was created as Parent/Guardian, not ENSA Prospect').toBe('False');
  expect(field('Sync Contact with SFMC'), 'Sync Contact with SFMC should be checked when a Contact is created').toBe('True');
}

// Validation: the one AI Engagement Profile record is actually linked back
// to this Contact — opens it (rather than only confirming it exists) and
// checks its own Contact lookup + Last Name mirror the identity that
// created it.
export async function verifyParentGuardianAIEngagementProfile(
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

// Validation: the one Relationship record actually links this
// Parent/Guardian to the Student it was tied to during creation — opens it
// (rather than only confirming the count went from 0 to 1) and checks
// Contact From/Contact To/Contact Role (to) against the two identities.
export async function verifyParentGuardianLinkedToStudent(
  contactRecord: ContactRecordPage,
  identity: ContactIdentity,
  studentFullName: string
): Promise<void> {
  await test.step('Verify Relationship record links the Parent/Guardian to the Student', async () => {
    await contactRecord.openQuickLinkRecord('Relationships', /TargetX_Base__RelationshipsB__r/, /^R-\d+$/);
    await contactRecord.clickTab('Details');

    const recordText = await contactRecord.getBodyText();
    expect(getFieldValue(recordText, 'Contact From'), 'Relationship Contact From should be the Student').toBe(studentFullName);
    expect(getFieldValue(recordText, 'Contact To'), 'Relationship Contact To should be this Parent/Guardian').toBe(identity.fullName);
    expect(getFieldValue(recordText, 'Contact Role (to)'), 'Relationship Contact Role (to) should be Parent').toBe('Parent');

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation: none of the ENSA-only related records exist on a
// Parent/Guardian Contact — confirmed live (every one of these came back
// at a (0) count), but that absence is only a real regression guard once
// it's asserted rather than just left unchecked. A future config change
// that started firing e.g. an Inquiry for a Parent/Guardian would
// otherwise pass silently. Affiliated Accounts is included too — this
// flow never does a school/org lookup, so it should stay empty as well.
export async function verifyParentGuardianHasNoEnsaOnlyRecords(
  contactRecord: ContactRecordPage
): Promise<void> {
  await test.step('Verify no Inquiry/Contact Lifecycle/Opportunity/Interaction/Enrollment History/Affiliated Account records were created', async () => {
    for (const linkName of ['Inquiries', 'Contact Lifecycles', 'Opportunities', 'Interactions', 'Enrollment History', 'Affiliated Accounts']) {
      const count = await contactRecord.getQuickLinkCount(linkName);
      expect(count, `"${linkName}" should have no records for a Parent/Guardian Contact`).toBe(0);
    }
  });
}
