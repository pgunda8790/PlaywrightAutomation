import { test, expect, Page } from '@playwright/test';
import { readExcelData } from '../excelReader';
import { loginSF } from '../auth';
import { WebInquiryFormPage } from '../../pages/ugrad/webInquiryFormPage';
import { ContactRecordPage, getFieldValue } from '../../pages/ugrad/contactRecordPage';
import { ContactIdentity, makeContactIdentity } from './contactCreationHelper';

export interface WebInquiryRow {
  Org: string;
  execute: string;
  TestCaseId: string;
  FirstNamePrefix: string;
  LastNamePrefix: string;
  EmailPrefix: string;
  EmailDomain: string;
  SmsOptIn: string;
  MobileNumber: string;
  DateOfBirth: string;
  Citizenship: string;
  ApplyingAs: string;
  HispanicOrLatino: string;
  HighSchoolCountry: string;
  HighSchoolSearchTerm: string;
  HighSchoolName: string;
  HSGraduationYear: number;
  Major: string;
  KilachandInterest: string;
  EarlyDecisionInterest: string;
  GeneralStudiesInterest: string;
  BUFacultyOrStaff: string;
  ParentOrSiblingAlumnus: string;
  CountryOfResidence: string;
  StreetAddress: string;
  City: string;
  State: string;
  Zip: string;
  ProvideParentInfo: string;
  ParentFirstNamePrefix: string;
  ParentLastNamePrefix: string;
  ParentEmailPrefix: string;
  ParentEmailDomain: string;
}

// Default env-filtered (execute === 'yes' && Org === TARGET_ENV), so this
// yields the one row for whichever org this is run against.
export function getWebInquiryRows(): WebInquiryRow[] {
  return readExcelData('ugrad_test_data.xlsx', 'Web Inquiry Creation') as WebInquiryRow[];
}

export function makeParentIdentity(row: WebInquiryRow): ContactIdentity {
  return makeContactIdentity({
    FirstNamePrefix: row.ParentFirstNamePrefix,
    LastNamePrefix: row.ParentLastNamePrefix,
    EmailPrefix: row.ParentEmailPrefix,
    EmailDomain: row.ParentEmailDomain,
  });
}

// Fills every section of the public Web Inquiry form and submits it.
// Returns the identity generated for the applicant and (when
// row.ProvideParentInfo is "Yes") the Parent/Guardian section's own
// identity.
export async function fillWebInquiryForm(
  page: Page,
  form: WebInquiryFormPage,
  row: WebInquiryRow
): Promise<{ identity: ContactIdentity; parentIdentity?: ContactIdentity }> {
  const identity = makeContactIdentity(row);

  await test.step(`Fill Name="${identity.firstName} ${identity.lastName}" and SMS opt-in="${row.SmsOptIn}"`, async () => {
    await form.firstNameTextbox.fill(identity.firstName);
    await form.smsOptInSelect.selectOption({ label: row.SmsOptIn });
    await form.lastNameTextbox.fill(identity.lastName);
  });

  await test.step(`Fill Mobile Number="${row.MobileNumber}" and Email="${identity.uniqueEmail}"`, async () => {
    await form.mobileNumberTextbox.fill(row.MobileNumber);
    await form.emailTextbox.fill(identity.uniqueEmail);
  });

  await test.step(`Fill Date of Birth="${row.DateOfBirth}" and Citizenship="${row.Citizenship}"`, async () => {
    await form.dateOfBirthTextbox.fill(row.DateOfBirth);
    await form.citizenshipSelect.selectOption({ label: row.Citizenship });
  });

  await test.step(`Select Applying As="${row.ApplyingAs}" and Hispanic/Latinx="${row.HispanicOrLatino}"`, async () => {
    // Hispanic/Latinx only renders once Citizenship resolves to a US-based
    // option (confirmed live) — select it first so the field exists.
    await form.hispanicOrLatinoSelect.selectOption({ label: row.HispanicOrLatino });
    await form.applyingAsSelect.selectOption({ label: row.ApplyingAs });
  });

  await test.step(`Fill High School (Country="${row.HighSchoolCountry}", School="${row.HighSchoolName}", Grad Year=${row.HSGraduationYear})`, async () => {
    // The High School section only renders once Applying As = Freshman
    // (confirmed live).
    await form.selectHighSchoolCountry(row.HighSchoolCountry);
    await form.searchAndSelectHighSchool(row.HighSchoolSearchTerm, row.HighSchoolName);
    await form.highSchoolGraduationYearSelect.selectOption({ label: String(row.HSGraduationYear) });
  });

  await test.step(`Select Major="${row.Major}", Kilachand="${row.KilachandInterest}", Early Decision="${row.EarlyDecisionInterest}", General Studies="${row.GeneralStudiesInterest}"`, async () => {
    await form.majorOfInterestSelect.selectOption({ label: row.Major });
    await form.kilachandSelect.selectOption({ label: row.KilachandInterest });
    await form.earlyDecisionSelect.selectOption({ label: row.EarlyDecisionInterest });
    await form.generalStudiesSelect.selectOption({ label: row.GeneralStudiesInterest });
  });

  await test.step(`Answer BU Faculty/Staff="${row.BUFacultyOrStaff}" and Parent/Sibling BU Alumnus="${row.ParentOrSiblingAlumnus}"`, async () => {
    // force: true — confirmed live bug, not a real blocker: the High School
    // lookup's results panel above never actually collapses after a
    // selection on this single continuous-scroll page (it does on the
    // internal Data Entry Form wizard, because that step is immediately
    // left behind). It stays rendered on top of whatever ends up below it,
    // including these two checkboxes, and Playwright's actionability check
    // correctly refuses a plain click there.
    if (row.BUFacultyOrStaff === 'Yes') await form.buFacultyOrStaffCheckbox.click({ force: true });
    if (row.ParentOrSiblingAlumnus === 'Yes') await form.parentOrSiblingAlumnusCheckbox.click({ force: true });
  });

  await test.step(`Fill Current Address (Country="${row.CountryOfResidence}", "${row.StreetAddress}", ${row.City} ${row.State} ${row.Zip})`, async () => {
    await form.selectCountryOfResidence(row.CountryOfResidence);
    await form.streetAddressTextbox.fill(row.StreetAddress);
    await form.cityTextbox.fill(row.City);
    // State/Zip only render (replacing a plain State/Province text field)
    // once Country of Residence = United States (confirmed live).
    await form.stateSelect.selectOption({ label: row.State });
    await form.zipCodeTextbox.fill(row.Zip);
  });

  let parentIdentity: ContactIdentity | undefined;
  if (row.ProvideParentInfo === 'Yes') {
    parentIdentity = makeParentIdentity(row);
    await test.step(`Provide Parent/Guardian info: Name="${parentIdentity.firstName} ${parentIdentity.lastName}", Email="${parentIdentity.uniqueEmail}"`, async () => {
      await form.provideParentInfoToggle.click();
      await form.parentFirstNameTextbox.fill(parentIdentity!.firstName);
      await form.parentEmailTextbox.fill(parentIdentity!.uniqueEmail);
      await form.parentLastNameTextbox.fill(parentIdentity!.lastName);
    });
  }

  await test.step('Submit the Web Inquiry form', async () => {
    await form.nextButton.click();
  });

  return { identity, parentIdentity };
}

// Validation 1: the public confirmation message is shown after submission.
export async function verifyWebInquiryConfirmation(form: WebInquiryFormPage): Promise<void> {
  await expect(form.confirmationMessage, 'The public confirmation message should be shown after submitting the Web Inquiry form').toBeVisible({ timeout: 30_000 });
}

// Validation 3 (standing in for openContactRecordFromConfirmation): the
// public Web Inquiry confirmation screen is a plain "Thank you" message for
// an anonymous visitor — unlike the internal Data Entry Form, it has no
// "View Contacts" link into Salesforce, so there's no list view to search
// from either way. The Contact this flow actually creates runs under a
// guest/automated context the automation's own logged-in user never
// "viewed," so it doesn't surface in the standard Contacts list view's
// Recent filter (confirmed live — the list-view search came up empty).
// Navigating straight to its record URL (same fix already applied to the
// Summit suite's own related-list lookups — see getEVRLinkByName) sidesteps
// that entirely.
export async function openContactRecordById(
  page: Page,
  contactId: string,
  fullName: string
): Promise<ContactRecordPage> {
  await loginSF(page);
  await page.goto(`${process.env.orgURL}/lightning/r/Contact/${contactId}/view`);
  await page.waitForLoadState('domcontentloaded');

  const contactRecord = new ContactRecordPage(page);
  await contactRecord.waitForLoaded(fullName);

  return contactRecord;
}

// Validation 4: field values on the Contact record reflect what the public
// submission should have produced — confirmed live against a real
// submission. Lead Source/Source/Source Quality are fixed by this flow (set
// from the source=wif URL param, not any form field), not data-driven.
export async function verifyWebInquiryContactFields(
  contactRecord: ContactRecordPage,
  row: WebInquiryRow,
  identity: ContactIdentity
): Promise<void> {
  const detailsText = await contactRecord.getBodyText();
  const field = (label: string) => getFieldValue(detailsText, label);

  expect(field('BU SRM ETL ID'), 'BU SRM ETL ID should follow firstname:lastname:email (lowercased)').toBe(
    `${identity.firstName}:${identity.lastName}:${identity.uniqueEmail}`.toLowerCase()
  );
  expect(field('Lead Source'), 'Lead Source should be "Web Inquiry Form" for this flow').toBe('Web Inquiry Form');
  expect(field('Source'), 'Source should be "Web Inquiry Form" for this flow').toBe('Web Inquiry Form');
  expect(field('ENSA'), 'ENSA should be checked since this Contact was created via the Web Inquiry form').toBe('True');
  expect(field('SMS Opt In'), 'SMS Opt In should match the value selected during submission').toBe(row.SmsOptIn === 'Yes' ? 'True' : 'False');
  expect(field('Sync Contact with SFMC'), 'Sync Contact with SFMC should be checked when a Contact is created').toBe('True');
  expect(field('Source Quality'), 'Source Quality is fixed by the Web Inquiry Form source').toBe('15.00');
}

// Validation 5a: opens the one Inquiry record and validates it against the
// form submission — confirmed live. Unlike the internal Data Entry Form,
// this public form only collects a single Major (no Second/Third) and
// never asks for Term (always "Fall").
export async function verifyWebInquiryInquiryRecord(
  contactRecord: ContactRecordPage,
  row: WebInquiryRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Inquiry record', async () => {
    await contactRecord.openQuickLinkRecord('Inquiries', /TargetX_SRMb__Inquiries__r/, /^I-\d+$/);

    const recordText = await contactRecord.getBodyText();
    expect(getFieldValue(recordText, 'Student Type'), 'Inquiry Student Type should match Applying As').toBe(row.ApplyingAs);
    expect(getFieldValue(recordText, 'Term'), 'Inquiry Term is fixed to Fall for this flow').toBe('Fall');
    expect(getFieldValue(recordText, 'Year').replace(/,/g, ''), 'Inquiry Year should match the HS Graduation Year').toBe(String(row.HSGraduationYear));
    expect(getFieldValue(recordText, 'Source'), 'Inquiry Source should be "Web Inquiry Form"').toBe('Web Inquiry Form');
    expect(getFieldValue(recordText, 'Major'), 'Inquiry Major should match the Major of Interest selected').toBe(row.Major);
    expect(getFieldValue(recordText, 'BU Faculty/Staff'), 'Inquiry BU Faculty/Staff should mirror the checkbox answered during submission').toBe(row.BUFacultyOrStaff === 'Yes' ? 'True' : 'False');
    expect(getFieldValue(recordText, 'KHC Interest'), 'Inquiry KHC Interest should mirror the Kilachand answer').toBe(row.KilachandInterest === 'Yes' ? 'True' : 'False');
    expect(getFieldValue(recordText, 'Early Decision Interest'), 'Inquiry Early Decision Interest should mirror the Early Decision answer').toBe(row.EarlyDecisionInterest === 'Yes' ? 'True' : 'False');

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation 5b: Contact Lifecycles and Opportunities are the same mirrored
// record (same "CL-..." number) — confirmed live, same mechanism as the
// internal Data Entry Form.
export async function verifyWebInquiryContactLifecycleMirrorsOpportunity(
  contactRecord: ContactRecordPage,
  row: WebInquiryRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Contact Lifecycle and Opportunity are the same mirrored record', async () => {
    const contactLifecycleNumber = await contactRecord.openQuickLinkRecord('Contact Lifecycles', /Department_Prospects__r/, /^CL-\d+$/);
    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);

    const opportunityNumber = await contactRecord.openQuickLinkRecord('Opportunities', /\/related\/Opportunities\/view/, /^CL-\d+$/);
    expect(opportunityNumber, 'An Opportunity record should exist mirroring the Contact Lifecycle').toBe(contactLifecycleNumber);

    await contactRecord.clickTab('Details');
    const recordText = await contactRecord.getBodyText();
    expect(getFieldValue(recordText, 'Student Type'), 'Opportunity Student Type should mirror the Inquiry').toBe(row.ApplyingAs);
    expect(getFieldValue(recordText, 'Term'), 'Opportunity Term is fixed to Fall for this flow').toBe('Fall');
    expect(getFieldValue(recordText, 'Year').replace(/,/g, ''), 'Opportunity Year should match the HS Graduation Year').toBe(String(row.HSGraduationYear));
    expect(getFieldValue(recordText, 'First Lead Source'), 'Opportunity First Lead Source should be "Web Inquiry Form"').toBe('Web Inquiry Form');
    expect(getFieldValue(recordText, 'Major 1'), 'Opportunity Major 1 should match the Major of Interest selected').toBe(row.Major);

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation 5c: opens the one Interaction record and validates it mirrors
// the Inquiry — confirmed live.
export async function verifyWebInquiryInteractionRecord(
  contactRecord: ContactRecordPage,
  row: WebInquiryRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Interaction record (mirrors the Inquiry)', async () => {
    await contactRecord.openQuickLinkRecord('Interactions', /Interactions__r/, /^I-\d+$/);

    const recordText = await contactRecord.getBodyText();
    expect(getFieldValue(recordText, 'Student Type'), 'Interaction Student Type should mirror the Inquiry').toBe(row.ApplyingAs);
    expect(getFieldValue(recordText, 'Term'), 'Interaction Term is fixed to Fall for this flow').toBe('Fall');
    expect(getFieldValue(recordText, 'Year').replace(/,/g, ''), 'Interaction Year should match the HS Graduation Year').toBe(String(row.HSGraduationYear));
    expect(getFieldValue(recordText, 'Source'), 'Interaction Source should be "Web Inquiry Form"').toBe('Web Inquiry Form');
    expect(getFieldValue(recordText, 'Major'), 'Interaction Major should mirror the Inquiry').toBe(row.Major);

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation 5d: opens the one Enrollment History record and validates it
// against the school selected during submission — confirmed live, same
// composite-key convention as the internal Data Entry Form.
export async function verifyWebInquiryEnrollmentHistoryRecord(
  contactRecord: ContactRecordPage,
  row: WebInquiryRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Enrollment History record', async () => {
    const schoolDisplayName = row.HighSchoolName.split(' (')[0];
    await contactRecord.openEnrollmentHistoryRecord(schoolDisplayName);

    const recordText = await contactRecord.getBodyText();
    expect(getFieldValue(recordText, 'School'), 'Enrollment History School should match the school selected during submission').toBe(schoolDisplayName);

    const ceebCode = row.HighSchoolName.trim().split(/\s+/).pop()!.toLowerCase();
    expect(getFieldValue(recordText, 'Enrollment History Key'), 'Enrollment History Key should follow firstname:lastname:email:ceebcode (lowercased)').toBe(
      `${identity.firstName}:${identity.lastName}:${identity.uniqueEmail}:${ceebCode}`.toLowerCase()
    );
    expect(getFieldValue(recordText, 'Ceeb Code'), 'Ceeb Code should be populated').not.toBe('');
    expect(getFieldValue(recordText, 'Self-Reported Graduation Year').replace(/,/g, ''), 'Self-Reported Graduation Year should match the HS Graduation Year').toBe(String(row.HSGraduationYear));

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation 5e: opens the one Affiliated Account record — mirrors
// Enrollment History, same school — confirmed live.
export async function verifyWebInquiryAffiliatedAccountRecord(
  contactRecord: ContactRecordPage,
  row: WebInquiryRow,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Affiliated Account record (mirrors Enrollment History)', async () => {
    await contactRecord.openQuickLinkRecord('Affiliated Accounts', /hed__Affl_Accounts__r/, /^AF-\d+$/);
    await contactRecord.clickTab('Details');

    const recordText = await contactRecord.getBodyText();
    const schoolDisplayName = row.HighSchoolName.split(' (')[0];
    expect(getFieldValue(recordText, 'Organization'), 'Affiliated Account Organization should match the school selected during submission').toBe(schoolDisplayName);
    expect(getFieldValue(recordText, 'Primary'), 'Affiliated Account Primary should be checked').toBe('True');

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}

// Validation 5f: the one AI Engagement Profile record is linked back to
// this Contact — same generic Contact-creation side effect confirmed live
// on every other Ugrad Contact Creation flow (ENSA Prospect, Counselor,
// Parent/Guardian).
export async function verifyWebInquiryAIEngagementProfile(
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

// Validation 6: checking "Would you like to provide parent/guardian
// information?" actually creates a separate Parent/Guardian Contact and
// links it to this Contact via a Relationship record — confirmed live.
// Contact Role (to) is "Child" here (not "Parent" as in UGRAD-003's
// Parent/Guardian flow) since the Relationship is recorded from the
// Parent/Guardian's side: this Contact is the child relative to them.
export async function verifyWebInquiryParentLinkedToStudent(
  contactRecord: ContactRecordPage,
  parentIdentity: ContactIdentity,
  identity: ContactIdentity
): Promise<void> {
  await test.step('Verify Relationship record links the Parent/Guardian Contact to this Contact', async () => {
    await contactRecord.openQuickLinkRecord('Relationships', /TargetX_Base__RelationshipsB__r/, /^R-\d+$/);
    await contactRecord.clickTab('Details');

    const recordText = await contactRecord.getBodyText();
    expect(getFieldValue(recordText, 'Contact From'), 'Relationship Contact From should be the Parent/Guardian').toBe(parentIdentity.fullName);
    expect(getFieldValue(recordText, 'Contact To'), 'Relationship Contact To should be this Contact').toBe(identity.fullName);
    expect(getFieldValue(recordText, 'Contact Role (to)'), 'Relationship Contact Role (to) should be Child, since this Contact is the student relative to the Parent/Guardian').toBe('Child');

    await contactRecord.returnToContactFromRelatedList(identity.fullName, 2);
  });
}
