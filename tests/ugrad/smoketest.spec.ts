import { test, expect, Page } from '@playwright/test';
import { loginSF } from '../../utils/auth';
import { runSOQL } from '../../utils/apiHelper';
import { getSFAccessToken } from '../../utils/sfJwtAuth';

// From a Contact list view (e.g. after clicking "View Contacts"), searches
// the list for the given Contact by full name and opens its record. The
// list-view search box re-renders the grid asynchronously, so the Name-column
// link is waited on explicitly rather than clicked immediately after Enter.
async function searchAndOpenContact(page: Page, firstName: string, lastName: string) {
  const fullName = `${firstName} ${lastName}`;

  // The search box exposes its accessible name via aria-label, not the
  // placeholder attribute. Click to focus it first, then type character-by-
  // character (.fill() sets the value directly without real keystroke
  // events, which this input doesn't pick up).
  const searchBox = page.locator("//input[@aria-label='Search this list...']");
  await searchBox.click();
  await searchBox.pressSequentially(fullName);
  await searchBox.press('Enter');

  const contactLink = page.getByRole('link', { name: fullName });
  await contactLink.waitFor({ state: 'visible' });
  await contactLink.click();

  await page.waitForURL(/\/lightning\/r\/Contact\/\w+\/view/);
}

// Reads a labelled field's rendered value off a Contact record page. Each
// field's value lives inside a Lightning web component's shadow DOM, which
// isn't reachable via outerHTML — but body.innerText() flattens shadow
// content correctly, laying each field out as consecutive lines: the label,
// an optional "Help <label>" line, the value, and (if editable) an
// "Edit <label>" line. Checkbox fields repeat the label again right after
// the True/False value (for the checkbox's own accessible name), which is
// what distinguishes them from a plain text value here.
function getFieldValue(pageText: string, label: string): string {
  const lines = pageText.split('\n').map(l => l.trim());
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== label) continue;
    let j = i + 1;
    if (lines[j] === `Help ${label}`) j++;
    const value = lines[j];
    if (value === `Edit ${label}`) continue; // a checkbox's own repeated label, not the field row
    if (value === '') continue; // the compact highlights-panel summary card has no value here — keep looking
    if ((value === 'True' || value === 'False') && lines[j + 1] === label) return value;
    return value;
  }
  throw new Error(`Field "${label}" not found on the record page`);
}

// Opens Salesforce, runs the recorded scenario, then hands control back to a
// human via page.pause() so the next steps can be recorded in the Inspector.
test('Open Salesforce for manual recording', async ({ page }) => {
  test.setTimeout(0); // no timeout — stays open until you close the Inspector

  await loginSF(page);

  // frontdoor.jsp doesn't always land on the Recruitment Manager app's Home
  // tab with the Data Entry Form ready — it can drop the automation user on
  // whatever was last viewed (e.g. a Contact record from an earlier run).
  // Only take the recovery path when that's actually the case: reopening
  // the app via the App Launcher (same pattern summitEventPage.ts uses for
  // the Summit Events app) when we're already on the right page just adds
  // flakiness for nothing.
  // isVisible() alone doesn't wait, so right after login (page still
  // rendering) it can false-negative before the Home page has actually
  // finished loading — wait briefly for the real state instead.
  const typeOfContact = page.getByRole('radiogroup', { name: 'Type of Contact' });
  const alreadyOnHome = await typeOfContact.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false);
  if (!alreadyOnHome) {
    await expect(async () => {
      await page.locator("//span[normalize-space(text())='App Launcher']").click();
      await expect(page.locator("//input[contains(@placeholder,'Search apps and items')]")).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 15000 });

    // .fill() doesn't trigger this search box's live-filter listener either
    // (same issue as the Contacts list-view search box) — type it out.
    const appSearch = page.locator("//input[contains(@placeholder,'Search apps and items')]");
    await appSearch.click();
    await appSearch.pressSequentially('Recruitment Manager');
    await page.locator("//a[@data-label='Recruitment Manager']").first().click();
    await expect(page.getByRole('heading', { name: 'Recruitment Manager', level: 1 })).toBeVisible({ timeout: 30_000 });
  }

  // Unique per run so the wizard always takes the "Email Does Not Match
  // Existing" branch — re-submitting the same email as an earlier
  // successful run throws an unhandled flow fault instead of creating a
  // new Contact. Name is suffixed the same way so a later list-view search
  // by full name resolves to exactly one row instead of colliding with
  // every other run's "testfirst testlast" Contact.
  const runStamp = Date.now();
  const uniqueEmail = `testuser.${runStamp}@gmail.com`;
  const firstName = `testfirst${runStamp}`;
  const lastName = `testlast${runStamp}`;

  await page.locator('.slds-radio_faux').first().click();
  await page.waitForTimeout(1000);
  await page.getByText('ENSA Prospect').click();
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForTimeout(1000);

  await page.getByLabel('*What is the source?').selectOption('Source_Picklist_Set.AMP');
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForTimeout(1000);

  await page.getByRole('textbox', { name: 'Email' }).fill(uniqueEmail);
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForTimeout(1000);

  // With a guaranteed-unique email there's no ambiguity to resolve, so
  // Salesforce skips the "Email Does Not Match Existing" confirmation page
  // entirely and lands directly on First/Last Name + Verify Email.
  await page.getByRole('textbox', { name: 'First Name' }).fill(firstName);
  await page.waitForTimeout(1000);
  await page.getByRole('textbox', { name: 'Last Name' }).fill(lastName);
  await page.waitForTimeout(1000);
  await page.getByRole('textbox', { name: 'Verify Email' }).fill(uniqueEmail);
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForTimeout(1000);

  await page.getByRole('textbox', { name: 'Date of Birth' }).fill('Nov 1, 2000');
  await page.waitForTimeout(1000);

  await page
    .getByRole('radiogroup', { name: '*Applying as' })
    .getByText('Freshman', { exact: true })
    .click();
  await page.waitForTimeout(1000);

  await page.getByRole('combobox', { name: 'HS Graduation Year/Year of Entry' }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('option', { name: '2024', exact: true }).click();
  await page.waitForTimeout(1000);

  await page.locator('input[id$="_myinput"]').fill('boston ');
  await page.waitForTimeout(1000);
  await page.getByRole('listbox').getByText('Boston Adventist Dream').first().click();
  await page.waitForTimeout(1000);

  await page.getByRole('combobox', { name: 'Citizenship Type' }).click();
  await page.waitForTimeout(1000);
  await page.getByText('US Citizen/Permanent Resident').click();
  await page.waitForTimeout(1000);

  await page.getByRole('combobox', { name: 'Are you Hispanic or Latino?' }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('option', { name: 'Hispanic/Latino', exact: true }).click();
  await page.waitForTimeout(1000);

  await page.locator('.slds-checkbox_faux').first().click();
  await page.waitForTimeout(1000);

  await page.getByRole('combobox', { name: 'First Major' }).click();
  await page.waitForTimeout(1000);
  await page.getByText('Accounting').click();
  await page.waitForTimeout(1000);

  await page.getByRole('combobox', { name: 'Second Major' }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('option', { name: 'Biomedical Engineering' }).click();
  await page.waitForTimeout(1000);

  await page.getByRole('combobox', { name: 'Third Major' }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('option', { name: 'Ancient Greek', exact: true }).click();
  await page.waitForTimeout(1000);

  await page.getByRole('combobox', { name: 'Special Interest' }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('option', { name: 'Cassaro, Thomas', exact: true }).click();
  await page.waitForTimeout(1000);

  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForTimeout(1000);

  // Validation 1: success message shown after submission
  await expect(page.getByText(/Contact created successfully/i)).toBeVisible();

  // Validation 2: the Contact was actually persisted in Salesforce with the
  // details submitted above. Polled — the record can lag a few seconds
  // behind the UI confirmation.
  const accessToken = await getSFAccessToken();
  const contactQuery = `SELECT Id, FirstName, LastName, Email FROM Contact
                         WHERE Email = '${uniqueEmail}' AND FirstName = '${firstName}' AND LastName = '${lastName}'
                         ORDER BY CreatedDate DESC LIMIT 1`;

  let contact: any;
  for (let attempt = 1; attempt <= 4; attempt++) {
    [contact] = await runSOQL(contactQuery, accessToken);
    if (contact) break;
    if (attempt < 4) await page.waitForTimeout(15_000);
  }

  expect(contact, 'Contact record should exist in Salesforce with the submitted details').toBeTruthy();
  console.log(`✅ Contact created successfully — Id: ${contact.Id}, Name: ${contact.FirstName} ${contact.LastName}, Email: ${contact.Email}`);

  // Validation 3: the new Contact is reachable from the confirmation
  // screen's "View Contacts" link, landing on the standard Contacts list
  // view (the screen shown in the screenshot), and can be found and opened
  // from there by name. The link opens in a new tab, so the resulting
  // "popup" page (not the original `page`) is what has to be driven from
  // here on.
  const [contactsPage] = await Promise.all([
    page.context().waitForEvent('page'),
    page.getByRole('link', { name: 'View Contacts' }).click(),
  ]);
  await contactsPage.waitForLoadState();
  await expect(contactsPage.locator("//input[@aria-label='Search this list...']")).toBeVisible({ timeout: 30_000 });

  await searchAndOpenContact(contactsPage, firstName, lastName);

  // waitForURL only confirms the URL changed, not that the record page has
  // finished rendering — wait for the Contact's own name heading first.
  await contactsPage.getByRole('heading', { name: `${firstName} ${lastName}`, level: 1 }).waitFor({ timeout: 30_000 });
  await contactsPage.waitForTimeout(3000);

  // Validation 4: field values on the Contact record reflect what the form
  // submission should have produced.
  const detailsText = await contactsPage.locator('body').innerText();

  expect(getFieldValue(detailsText, 'Preferred First Name'), 'Preferred First Name should default to the first name when no preferred name is given').toBe(firstName);
  expect(getFieldValue(detailsText, 'Lead Source'), 'Lead Source should match the source selected during creation').toBe('AMP');
  expect(getFieldValue(detailsText, 'Source'), 'Source should match the source selected during creation').toBe('AMP');
  expect(getFieldValue(detailsText, 'BU SRM ETL ID'), 'BU SRM ETL ID should follow firstname:lastname:email').toBe(`${firstName}:${lastName}:${uniqueEmail}`);

  // Prospect Contact Score is computed from other fields — known gap,
  // validated manually rather than by automation.

  expect(getFieldValue(detailsText, 'ENSA'), 'ENSA should be checked since this Contact was created as ENSA Prospect').toBe('True');
  expect(getFieldValue(detailsText, 'Source Quality'), 'Source Quality should be 15 for ENSA').toBe('15.00');
  expect(getFieldValue(detailsText, 'Primary Ed Institution HS Text'), 'Primary Ed Institution HS Text should match the school selected during creation').toBe('Boston Adventist Dream Academy (Dorchester MA) D02454');
  expect(getFieldValue(detailsText, 'Sync Contact with SFMC'), 'Sync Contact with SFMC should be checked when a Contact is created').toBe('True');

  expect(getFieldValue(detailsText, 'Anticipated Start Term Year')).toBe('Fall 2024');
  expect(getFieldValue(detailsText, 'Anticipated Start Term')).toBe('Fall');
  expect(getFieldValue(detailsText, 'Anticipated Start Year').replace(/,/g, '')).toBe('2024');
  expect(getFieldValue(detailsText, 'Student Type')).toBe('Freshman');

  // Validation 5: related-list quick links. Expand "Show All", then follow
  // the Inquiries link through to its related-list page and confirm the
  // URL reflects the expected child-relationship API name.
  const panel = contactsPage.locator('article').filter({ has: contactsPage.getByText('Related List Quick Links') });
  await panel.getByRole('link', { name: /Show All/ }).click();
  await contactsPage.waitForTimeout(1000);

  await panel.getByRole('link', { name: /^Inquiries/ }).click();
  await contactsPage.waitForURL(/TargetX_SRMb__Inquiries__r/, { timeout: 30_000 });
  await contactsPage.waitForTimeout(5000);

  await contactsPage.getByText(/^I-\d+$/).first().click();
  await contactsPage.waitForURL(/\/lightning\/r\/TargetX_SRMb__Inquiry__c\/\w+\/view/, { timeout: 30_000 });
  await contactsPage.waitForTimeout(3000);

  // Validate the Inquiry's own fields against the form input (Student
  // Type/Term/Year/Source carry straight over; College 1-3 are what each
  // selected Major deterministically maps to).
  const inquiryText = await contactsPage.locator('body').innerText();
  expect(getFieldValue(inquiryText, 'Student Type')).toBe('Freshman');
  expect(getFieldValue(inquiryText, 'Term')).toBe('Fall');
  expect(getFieldValue(inquiryText, 'Year').replace(/,/g, '')).toBe('2024');
  expect(getFieldValue(inquiryText, 'Source')).toBe('AMP');
  expect(getFieldValue(inquiryText, 'Major')).toBe('Accounting');
  expect(getFieldValue(inquiryText, 'College 1')).toBe('Questrom School of Business');
  expect(getFieldValue(inquiryText, 'Major 2')).toBe('Biomedical Engineering');
  expect(getFieldValue(inquiryText, 'College 2')).toBe('College of Engineering');
  expect(getFieldValue(inquiryText, 'Major 3')).toBe('Ancient Greek');
  expect(getFieldValue(inquiryText, 'College 3')).toBe('College of Arts & Sciences');

  // Contact Lifecycles: back on the Contact record, follow its quick link
  // and confirm it opens a record.
  await contactsPage.goBack(); // Inquiry record -> Inquiries related list
  await contactsPage.goBack(); // Inquiries related list -> Contact record
  await contactsPage.getByRole('heading', { name: `${firstName} ${lastName}`, level: 1 }).waitFor({ timeout: 30_000 });
  await contactsPage.waitForTimeout(2000);

  // Browser back-navigation can restore the panel already expanded (bfcache
  // keeps whatever state it was in before) — only click "Show All" if the
  // target link isn't already showing.
  const panel2 = contactsPage.locator('article').filter({ has: contactsPage.getByText('Related List Quick Links') });
  const contactLifecyclesLink = panel2.getByRole('link', { name: /^Contact Lifecycles/ });
  const alreadyExpanded = await contactLifecyclesLink.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
  if (!alreadyExpanded) {
    await panel2.getByRole('link', { name: /Show All/ }).click();
    await contactsPage.waitForTimeout(1000);
  }
  await contactLifecyclesLink.scrollIntoViewIfNeeded();
  await contactLifecyclesLink.click();
  await contactsPage.waitForURL(/Department_Prospects__r/, { timeout: 30_000 });
  await contactsPage.waitForTimeout(3000);

  // Open the one Contact Lifecycle record and confirm it loads.
  await contactsPage.getByRole('link', { name: /^CL-\d+$/ }).first().click();
  await contactsPage.waitForURL(/\/lightning\/r\/.+\/view/, { timeout: 30_000 });
  await contactsPage.waitForTimeout(2000);
  await expect(contactsPage.getByRole('heading', { level: 1 }).first(), 'Contact Lifecycle record should open').toBeVisible();

  await page.pause();
});
