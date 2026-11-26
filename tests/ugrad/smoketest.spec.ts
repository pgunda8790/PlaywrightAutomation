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

// Opens Salesforce, runs the recorded scenario, then hands control back to a
// human via page.pause() so the next steps can be recorded in the Inspector.
test('Open Salesforce for manual recording', async ({ page }) => {
  test.setTimeout(0); // no timeout — stays open until you close the Inspector

  await loginSF(page);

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

  await page.pause();
  
});
