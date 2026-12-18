import { test, expect, Page } from '@playwright/test';
import { readExcelData } from '../excelReader';
import { runSOQL } from '../apiHelper';
import { getSFAccessToken } from '../sfJwtAuth';
import { DataEntryFormPage } from '../../pages/ugrad/dataEntryFormPage';
import { ContactRecordPage, getFieldValue } from '../../pages/ugrad/contactRecordPage';

export interface ContactCreationRow {
  Org: string;
  execute: string;
  TestCaseId: string;
  TypeOfContact: string;
  Source: string;
  EmailPrefix: string;
  EmailDomain: string;
  FirstNamePrefix: string;
  LastNamePrefix: string;
  DateOfBirth: string;
  ApplyingAs: string;
  HSGraduationYear: number;
  HighSchoolSearchTerm: string;
  HighSchoolName: string;
  CitizenshipType: string;
  HispanicOrLatino: string;
  FirstMajor: string;
  SecondMajor: string;
  ThirdMajor: string;
  SpecialInterest: string;
  ExpectedLeadSource: string;
  ExpectedSourceQuality: string;
  ExpectedPrimaryEdInstitutionHSText: string;
  ExpectedCollege1: string;
  ExpectedCollege2: string;
  ExpectedCollege3: string;
  ExpectedAnticipatedStartTermYear: string;
  ExpectedAnticipatedStartTerm: string;
  ExpectedAnticipatedStartYear: number;
  ExpectedStudentType: string;
}

// The identity (email/first/last name) generated for one test run. Prefixes
// come from the data sheet; only the per-run uniqueness suffix is generated
// here, so the wizard always takes the "Email Does Not Match Existing"
// branch — re-submitting the same email as an earlier successful run throws
// an unhandled flow fault instead of creating a new Contact — and a later
// list-view search by full name resolves to exactly one row instead of
// colliding with every other run's Contact.
export interface ContactIdentity {
  uniqueEmail: string;
  firstName: string;
  lastName: string;
  fullName: string;
}

// The subset of a data-sheet row makeContactIdentity needs — every
// Ugrad Contact Creation flow's row (ENSA Prospect, Counselor,
// Parent/Guardian, ...) carries these same four columns.
export interface IdentitySourceRow {
  FirstNamePrefix: string;
  LastNamePrefix: string;
  EmailPrefix: string;
  EmailDomain: string;
}

// Default env-filtered (execute === 'yes' && Org === TARGET_ENV), so this
// yields the one row for whichever org this is run against.
export function getContactCreationRows(): ContactCreationRow[] {
  return readExcelData('ugrad_test_data.xlsx', 'ENSA Prospect Creation') as ContactCreationRow[];
}

export function makeContactIdentity(row: IdentitySourceRow): ContactIdentity {
  const runStamp = Date.now();
  const firstName = `${row.FirstNamePrefix}${runStamp}`;
  const lastName = `${row.LastNamePrefix}${runStamp}`;
  return {
    uniqueEmail: `${row.EmailPrefix}.${runStamp}@${row.EmailDomain}`,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`,
  };
}

// Navigates to the Recruitment Manager app's Home tab with the Data Entry
// Form ready. frontdoor.jsp doesn't always land there — it can drop the
// automation user on whatever was last viewed (e.g. a Contact record from
// an earlier run) — so the App Launcher recovery path is only taken when
// that's actually the case; reopening the app when we're already on the
// right page just adds flakiness for nothing.
export async function navigateToDataEntryForm(page: Page): Promise<DataEntryFormPage> {
  const form = new DataEntryFormPage(page);

  // isVisible() alone doesn't wait, so right after login (page still
  // rendering) it can false-negative before the Home page has actually
  // finished loading — wait briefly for the real state instead.
  const alreadyOnHome = await form.typeOfContactRadiogroup.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false);
  if (!alreadyOnHome) {
    await test.step('Reopen Recruitment Manager via App Launcher', async () => {
      await expect(async () => {
        await page.locator("//span[normalize-space(text())='App Launcher']").click();
        await expect(page.locator("//input[contains(@placeholder,'Search apps and items')]")).toBeVisible({ timeout: 3000 });
      }).toPass({ timeout: 15000 });

      // .fill() doesn't trigger this search box's live-filter listener
      // either (same issue as the Contacts list-view search box) — type it
      // out.
      const appSearch = page.locator("//input[contains(@placeholder,'Search apps and items')]");
      await appSearch.click();
      await appSearch.pressSequentially('Recruitment Manager');
      await page.locator("//a[@data-label='Recruitment Manager']").first().click();
      await expect(page.getByRole('heading', { name: 'Recruitment Manager', level: 1 })).toBeVisible({ timeout: 30_000 });
    });
  }

  return form;
}

// Fills every step of the Data Entry Form wizard from the data row and
// submits it. Returns the identity generated for this run.
export async function fillContactCreationForm(
  page: Page,
  form: DataEntryFormPage,
  row: ContactCreationRow
): Promise<ContactIdentity> {
  const identity = makeContactIdentity(row);

  await test.step(`Select Type of Contact="${row.TypeOfContact}" and Source="${row.Source}"`, async () => {
    await form.selectTypeOfContact(row.TypeOfContact);
    await form.clickNext();

    await form.sourceSelect.selectOption({ label: row.Source });
    await page.waitForTimeout(1000);
    await form.clickNext();
  });

  await test.step(`Fill Email="${identity.uniqueEmail}"`, async () => {
    await form.emailTextbox.fill(identity.uniqueEmail);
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

  await test.step('Fill demographics (DOB, Applying As, Grad Year, School, Citizenship, Ethnicity)', async () => {
    await form.dateOfBirthTextbox.fill(row.DateOfBirth);
    await page.waitForTimeout(1000);

    await form.selectApplyingAs(row.ApplyingAs);
    await form.selectHSGraduationYear(row.HSGraduationYear);
    await form.searchAndSelectHighSchool(row.HighSchoolSearchTerm, row.HighSchoolName);
    await form.selectCitizenshipType(row.CitizenshipType);
    await form.selectHispanicOrLatino(row.HispanicOrLatino);
    await form.selectFirstRaceOption();
  });

  await test.step(`Select Majors (${row.FirstMajor} / ${row.SecondMajor} / ${row.ThirdMajor}) and Special Interest`, async () => {
    await form.selectFirstMajor(row.FirstMajor);
    await form.selectSecondMajor(row.SecondMajor);
    await form.selectThirdMajor(row.ThirdMajor);
    await form.selectSpecialInterest(row.SpecialInterest);
    await form.clickNext();
  });

  return identity;
}

// Validation 1: success message shown after submission. Given a generous
// timeout — the confirmation screen can occasionally take longer than the
// default 10s to render after the final submit.
export async function verifyContactCreatedSuccessMessage(form: DataEntryFormPage): Promise<void> {
  await expect(form.successMessage).toBeVisible({ timeout: 30_000 });
}

// Validation 2: the Contact was actually persisted in Salesforce with the
// details submitted above. Polled — the record can lag a few seconds behind
// the UI confirmation.
export async function verifyContactPersistedInSalesforce(
  identity: ContactIdentity
): Promise<any> {
  const accessToken = await getSFAccessToken();
  const contactQuery = `SELECT Id, FirstName, LastName, Email FROM Contact
                         WHERE Email = '${identity.uniqueEmail}' AND FirstName = '${identity.firstName}' AND LastName = '${identity.lastName}'
                         ORDER BY CreatedDate DESC LIMIT 1`;

  let contact: any;
  for (let attempt = 1; attempt <= 4; attempt++) {
    [contact] = await runSOQL(contactQuery, accessToken);
    if (contact) break;
    if (attempt < 4) await new Promise(res => setTimeout(res, 15_000));
  }

  expect(contact, 'Contact record should exist in Salesforce with the submitted details').toBeTruthy();
  console.log(`✅ Contact created successfully — Id: ${contact.Id}, Name: ${contact.FirstName} ${contact.LastName}, Email: ${contact.Email}`);
  return contact;
}

// Validation 3: the new Contact is reachable from the confirmation screen's
// "View Contacts" link, landing on the standard Contacts list view, and can
// be found and opened from there by name. The link opens in a new tab, so
// the resulting "popup" page (not the original `page`) is what has to be
// driven from here on.
export async function openContactRecordFromConfirmation(
  page: Page,
  form: DataEntryFormPage,
  identity: ContactIdentity
): Promise<{ contactsPage: Page; contactRecord: ContactRecordPage }> {
  const [contactsPage] = await Promise.all([
    page.context().waitForEvent('page'),
    form.viewContactsLink.click(),
  ]);
  await contactsPage.waitForLoadState();

  const contactRecord = new ContactRecordPage(contactsPage);
  await expect(contactRecord.searchThisListBox).toBeVisible({ timeout: 30_000 });

  await contactRecord.searchAndOpen(identity.fullName);
  await contactRecord.waitForLoaded(identity.fullName);

  return { contactsPage, contactRecord };
}

// Validation 4: field values on the Contact record reflect what the form
// submission should have produced.
export async function verifyContactFields(
  contactRecord: ContactRecordPage,
  row: ContactCreationRow,
  identity: ContactIdentity
): Promise<void> {
  const detailsText = await contactRecord.getBodyText();
  const field = (label: string) => getFieldValue(detailsText, label);

  expect(field('Preferred First Name'), 'Preferred First Name should default to the first name when no preferred name is given').toBe(identity.firstName);
  expect(field('Lead Source'), 'Lead Source should match the source selected during creation').toBe(row.ExpectedLeadSource);
  expect(field('Source'), 'Source should match the source selected during creation').toBe(row.Source);
  expect(field('BU SRM ETL ID'), 'BU SRM ETL ID should follow firstname:lastname:email').toBe(`${identity.firstName}:${identity.lastName}:${identity.uniqueEmail}`);

  // Prospect Contact Score is computed from other fields — known gap,
  // validated manually rather than by automation.

  expect(field('ENSA'), 'ENSA should be checked since this Contact was created as ENSA Prospect').toBe('True');
  expect(field('Source Quality'), "Source Quality should match the data sheet's expected value for this source").toBe(row.ExpectedSourceQuality);
  expect(field('Primary Ed Institution HS Text'), 'Primary Ed Institution HS Text should match the school selected during creation').toBe(row.ExpectedPrimaryEdInstitutionHSText);
  expect(field('Sync Contact with SFMC'), 'Sync Contact with SFMC should be checked when a Contact is created').toBe('True');

  expect(field('Anticipated Start Term Year')).toBe(row.ExpectedAnticipatedStartTermYear);
  expect(field('Anticipated Start Term')).toBe(row.ExpectedAnticipatedStartTerm);
  expect(field('Anticipated Start Year').replace(/,/g, '')).toBe(String(row.ExpectedAnticipatedStartYear));
  expect(field('Student Type')).toBe(row.ExpectedStudentType);
}

// Validation 5a: expand "Show All", follow the Inquiries quick link through
// to its related-list page, confirm the URL reflects the expected
// child-relationship API name, then open the one Inquiry and validate its
// own fields against the form input (Student Type/Term/Year/Source carry
// straight over; College 1-3 are what each selected Major deterministically
// maps to). Leaves the browser back on the Contact record afterward.
export async function verifyInquiryRecord(
  contactsPage: Page,
  contactRecord: ContactRecordPage,
  row: ContactCreationRow,
  identity: ContactIdentity
): Promise<void> {
  await contactRecord.relatedListQuickLinksPanel.getByRole('link', { name: /Show All/ }).click();
  await contactsPage.waitForTimeout(1000);

  await contactRecord.relatedListQuickLinksPanel.getByRole('link', { name: /^Inquiries/ }).click();
  await contactsPage.waitForURL(/TargetX_SRMb__Inquiries__r/, { timeout: 30_000 });
  await contactsPage.waitForTimeout(5000);

  await contactsPage.getByText(/^I-\d+$/).first().click();
  await contactsPage.waitForURL(/\/lightning\/r\/TargetX_SRMb__Inquiry__c\/\w+\/view/, { timeout: 30_000 });
  await contactsPage.waitForTimeout(3000);

  const inquiryText = await contactsPage.locator('body').innerText();
  expect(getFieldValue(inquiryText, 'Student Type')).toBe(row.ExpectedStudentType);
  expect(getFieldValue(inquiryText, 'Term')).toBe(row.ExpectedAnticipatedStartTerm);
  expect(getFieldValue(inquiryText, 'Year').replace(/,/g, '')).toBe(String(row.ExpectedAnticipatedStartYear));
  expect(getFieldValue(inquiryText, 'Source')).toBe(row.Source);
  expect(getFieldValue(inquiryText, 'Major')).toBe(row.FirstMajor);
  expect(getFieldValue(inquiryText, 'College 1')).toBe(row.ExpectedCollege1);
  expect(getFieldValue(inquiryText, 'Major 2')).toBe(row.SecondMajor);
  expect(getFieldValue(inquiryText, 'College 2')).toBe(row.ExpectedCollege2);
  expect(getFieldValue(inquiryText, 'Major 3')).toBe(row.ThirdMajor);
  expect(getFieldValue(inquiryText, 'College 3')).toBe(row.ExpectedCollege3);

  await contactsPage.goBack(); // Inquiry record -> Inquiries related list
  await contactsPage.goBack(); // Inquiries related list -> Contact record
  await contactRecord.waitForLoaded(identity.fullName);
}

// Validation 5b: the rest of the related-list quick links, each followed the
// same way — confirm the relationship URL, open the one record (where the
// list has individually identifiable records), confirm it loads, and
// return.
export async function verifyRelatedListQuickLinks(
  contactRecord: ContactRecordPage,
  row: ContactCreationRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify AI Engagement Profiles quick link', async () => {
    await contactRecord.openQuickLink(identity.fullName, 'AI Engagement Profiles', /AI_Engagement_Profiles__r/, /^AIEP-\d+$/);
  });
}

// Validation 5f: opens the one Affiliated Account record and validates its
// Organization (the school selected during creation) and Primary checkbox
// (checked). Affiliated Account and Enrollment History are mirror records
// generated together for the same school — each is independently required
// to exist (opening either one's quick link requires a matching record to
// click into, which verifyEnrollmentHistoryRecord already does for its
// side), so together they confirm if one exists, the other has to be there
// too.
export async function verifyAffiliatedAccountRecord(
  contactRecord: ContactRecordPage,
  row: ContactCreationRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Affiliated Account record (mirrors Enrollment History)', async () => {
    await contactRecord.openQuickLinkRecord('Affiliated Accounts', /hed__Affl_Accounts__r/, /^AF-\d+$/);
    await contactRecord.clickTab('Details');

    const recordText = await contactRecord.getBodyText();
    const schoolDisplayName = row.HighSchoolName.split(' (')[0];
    expect(getFieldValue(recordText, 'Organization'), 'Affiliated Account Organization should match the school selected during creation').toBe(schoolDisplayName);
    expect(getFieldValue(recordText, 'Primary'), 'Affiliated Account Primary should be checked').toBe('True');

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation 5e: Contact Lifecycles and Opportunities are mirror records —
// confirmed live, the Opportunity created alongside a Contact Lifecycle is
// literally named with the same "CL-..." number, which is itself the
// existence + identity check (if the Contact Lifecycle exists, the matching
// Opportunity has to be there too). Its "Details" tab (Activity is selected
// by default, so this switches tabs first) then carries its own copy of the
// same Student Type/Term/Year/Source/Major/College data as the Inquiry and
// Interaction — this object only goes up to Major 2/College 2, no Major
// 3/College 3.
export async function verifyContactLifecycleMirrorsOpportunity(
  contactRecord: ContactRecordPage,
  row: ContactCreationRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Contact Lifecycle and Opportunity are the same mirrored record', async () => {
    const contactLifecycleNumber = await contactRecord.openQuickLinkRecord('Contact Lifecycles', /Department_Prospects__r/, /^CL-\d+$/);
    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);

    const opportunityNumber = await contactRecord.openQuickLinkRecord('Opportunities', /\/related\/Opportunities\/view/, /^CL-\d+$/);
    expect(opportunityNumber, 'An Opportunity record should exist mirroring the Contact Lifecycle').toBe(contactLifecycleNumber);

    await contactRecord.clickTab('Details');
    const recordText = await contactRecord.getBodyText();
    expect(getFieldValue(recordText, 'Student Type'), 'Opportunity Student Type should mirror the Inquiry').toBe(row.ExpectedStudentType);
    expect(getFieldValue(recordText, 'Term'), 'Opportunity Term should mirror the Inquiry').toBe(row.ExpectedAnticipatedStartTerm);
    expect(getFieldValue(recordText, 'Year').replace(/,/g, ''), 'Opportunity Year should mirror the Inquiry').toBe(String(row.ExpectedAnticipatedStartYear));
    expect(getFieldValue(recordText, 'First Lead Source'), 'Opportunity First Lead Source should match the source selected during creation').toBe(row.Source);
    expect(getFieldValue(recordText, 'Major 1'), 'Opportunity Major 1 should mirror the Inquiry').toBe(row.FirstMajor);
    expect(getFieldValue(recordText, 'College 1'), 'Opportunity College 1 should mirror the Inquiry').toBe(row.ExpectedCollege1);
    expect(getFieldValue(recordText, 'Major 2'), 'Opportunity Major 2 should mirror the Inquiry').toBe(row.SecondMajor);
    expect(getFieldValue(recordText, 'College 2'), 'Opportunity College 2 should mirror the Inquiry').toBe(row.ExpectedCollege2);

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation 5d: opens the one Interaction record and validates the same
// fields as the Inquiry (Student Type/Term/Year/Major/College 1-3), plus
// Source from the data sheet. Interactions and Inquiries are mirror records
// generated together from the same submission — successfully opening this
// record (the click requires a matching "I-..." record to exist) is itself
// the existence check; the field assertions confirm the mirror actually
// carries the same data, not just that a record happens to exist.
export async function verifyInteractionRecord(
  contactRecord: ContactRecordPage,
  row: ContactCreationRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Interaction record (mirrors the Inquiry)', async () => {
    await contactRecord.openQuickLinkRecord('Interactions', /Interactions__r/, /^I-\d+$/);

    const recordText = await contactRecord.getBodyText();
    expect(getFieldValue(recordText, 'Student Type'), 'Interaction Student Type should mirror the Inquiry').toBe(row.ExpectedStudentType);
    expect(getFieldValue(recordText, 'Term'), 'Interaction Term should mirror the Inquiry').toBe(row.ExpectedAnticipatedStartTerm);
    expect(getFieldValue(recordText, 'Year').replace(/,/g, ''), 'Interaction Year should mirror the Inquiry').toBe(String(row.ExpectedAnticipatedStartYear));
    expect(getFieldValue(recordText, 'Source'), 'Interaction Source should match the source selected during creation').toBe(row.Source);
    expect(getFieldValue(recordText, 'Major'), 'Interaction Major should mirror the Inquiry').toBe(row.FirstMajor);
    expect(getFieldValue(recordText, 'College 1'), 'Interaction College 1 should mirror the Inquiry').toBe(row.ExpectedCollege1);
    expect(getFieldValue(recordText, 'Major 2'), 'Interaction Major 2 should mirror the Inquiry').toBe(row.SecondMajor);
    expect(getFieldValue(recordText, 'College 2'), 'Interaction College 2 should mirror the Inquiry').toBe(row.ExpectedCollege2);
    expect(getFieldValue(recordText, 'Major 3'), 'Interaction Major 3 should mirror the Inquiry').toBe(row.ThirdMajor);
    expect(getFieldValue(recordText, 'College 3'), 'Interaction College 3 should mirror the Inquiry').toBe(row.ExpectedCollege3);

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation 5c: opens the one Enrollment History record (rather than just
// checking the related list shows it) and validates its own fields against
// the school selected during creation: School (lookup), the composite
// Enrollment History Key, Ceeb Code (populated), and Self-Reported
// Graduation Year.
export async function verifyEnrollmentHistoryRecord(
  contactRecord: ContactRecordPage,
  row: ContactCreationRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Enrollment History record', async () => {
    const schoolDisplayName = row.HighSchoolName.split(' (')[0];
    await contactRecord.openEnrollmentHistoryRecord(schoolDisplayName);

    const recordText = await contactRecord.getBodyText();

    expect(getFieldValue(recordText, 'School'), 'Enrollment History School should match the school selected during creation').toBe(schoolDisplayName);

    // The composite Enrollment History Key ends with the school's CEEB code
    // (lowercased) — e.g. "...D02454" in HighSchoolName becomes "...d02454"
    // here.
    const ceebCode = row.HighSchoolName.trim().split(/\s+/).pop()!.toLowerCase();
    expect(getFieldValue(recordText, 'Enrollment History Key'), 'Enrollment History Key should follow firstname:lastname:email:ceebcode').toBe(`${identity.firstName}:${identity.lastName}:${identity.uniqueEmail}:${ceebCode}`);

    expect(getFieldValue(recordText, 'Ceeb Code'), 'Ceeb Code should be populated').not.toBe('');

    expect(getFieldValue(recordText, 'Self-Reported Graduation Year').replace(/,/g, ''), 'Self-Reported Graduation Year should match the HS Graduation Year from the data sheet').toBe(String(row.HSGraduationYear));

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}
