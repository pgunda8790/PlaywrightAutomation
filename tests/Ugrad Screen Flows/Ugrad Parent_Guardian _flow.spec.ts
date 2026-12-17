
import { test, expect } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';

// Ugrad Parent/Guardian flow (apstage): create a Parent/Guardian Contact through the
// "Data Entry Form" on the Recruitment Manager Home page.
//
//   $env:TEST_ENV='apstage'; npx playwright test "tests/Ugrad Screen Flows/Ugrad ParentGuard" --headed --project=chromium
//
// Note: the flow saves the Parent/Guardian Contact when Next is clicked on the
// name screen, before the student steps.

const STUDENT_EMAIL = 'testlatha@yahoo.com';

test.describe('Ugrad Parent/Guardian Flow', () => {
  test('Create Parent/Guardian Contact via Data Entry Form', async ({ page }) => {
    test.setTimeout(180000);

    // Unique data per run so the email never matches an existing Contact
    // (a match would add a "Select from List of Contacts" screen)
    const runId = Date.now();
    const firstName = `Parenttest${runId}`;
    const lastName = `Test${runId}`;
    const email = `parenttest${runId}@test.com`;
    const fullName = `${firstName} ${lastName}`;

    // Log in to Salesforce with JWT
    const accessToken = await getSFAccessToken();
    await page.goto(`${process.env.orgURL}/secur/frontdoor.jsp?sid=${accessToken}`);
    await page.waitForURL(/lightning/, { timeout: 60000 });
    await page.getByRole('link', { name: 'Home' }).click();

    // The Data Entry Form card on Home (exact match skips "Recent Data Entry Form Updates")
    const form = page.locator('div')
      .filter({ has: page.getByRole('heading', { name: 'Data Entry Form', exact: true }) })
      .filter({ has: page.getByRole('button', { name: 'Next' }) })
      .last();
    const next = form.getByRole('button', { name: 'Next' });

    // Screen 1: Type of Contact
    await expect(form.getByRole('group', { name: 'Type of Contact' })).toBeVisible({ timeout: 30000 });
    await form.getByText('Parent/Guardian', { exact: true }).click();
    await next.click();

    // Screen 2: Did the Parent/Guardian attend an event?
    await expect(form.getByText('Did the Parent/Guardian attend an event?')).toBeVisible({ timeout: 30000 });
    await form.getByText('No', { exact: true }).click();
    await next.click();

    // Screen 3: Parent/Guardian Email
    await form.getByRole('textbox', { name: 'Parent/Guardian Email' }).fill(email);
    await next.click();

    // Screen 4: Name + Verify Email (Email is prefilled and read-only). Next saves the Contact.
    await form.getByRole('textbox', { name: 'First Name' }).fill(firstName);
    await form.getByRole('textbox', { name: 'Last Name' }).fill(lastName);
    await expect(form.getByRole('textbox', { name: 'Email', exact: true })).toHaveValue(email);
    await form.getByRole('textbox', { name: 'Verify Email' }).fill(email);
    await next.click();

    // Screen 5: Student Email
    await form.getByRole('textbox', { name: 'Student Email' }).fill(STUDENT_EMAIL);
    await next.click();

    // Screen 6: Select from List of Student Contacts
    // (STUDENT_EMAIL belongs to an existing student, so pick the first matching record)
    await expect(form.getByText('Select from List of Student Contacts')).toBeVisible({ timeout: 30000 });
    await form.locator('.slds-radio_faux').first().click();
    await next.click();

    // Confirmation
    await expect(page.getByText('Contact created successfully')).toBeVisible({ timeout: 30000 });
    console.log(`Created Parent/Guardian Contact: ${fullName} <${email}>`);

    // View Contacts opens the Recent Data Entry Form Updates list in a new tab
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('link', { name: 'View Contacts' }).click();
    const contactsPage = await popupPromise;
    await contactsPage.waitForURL(/\/lightning\/o\/Contact\/list/, { timeout: 60000 });

    // Search the list for the Contact just created and open it
    const listSearch = contactsPage.getByRole('searchbox', { name: 'Search this list...' });
    await listSearch.fill(fullName);
    await listSearch.press('Enter');
    const contactLink = contactsPage.getByRole('link', { name: fullName, exact: true });
    await expect(contactLink).toBeVisible({ timeout: 30000 });
    await contactLink.click();
    await contactsPage.waitForURL(/\/lightning\/r\/(Contact\/)?003\w+\/view/, { timeout: 60000 });
  });
});
