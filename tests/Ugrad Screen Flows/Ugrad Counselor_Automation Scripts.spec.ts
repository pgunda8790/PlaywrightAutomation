import { test, expect } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';

// Ugrad Counselor flow (apstage): create a Counselor Contact through the
// "Data Entry Form" on the Recruitment Manager Home page.
//
//   $env:TEST_ENV='apstage'; npx playwright test "tests/Ugrad Counselor Flow" --headed --project=chromium

const ORGANIZATION = '(CAUSE) Camden Aquarium Urban';

test.describe('Ugrad Counselor Flow', () => {
  test('Create Counselor Contact via Data Entry Form', async ({ page }) => {
    test.setTimeout(180000);

    // Unique data per run so the Counselor Email is never a duplicate
    const runId = Date.now();
    const firstName = `Counselor${runId}`;
    const lastName = `Test${runId}`;
    const email = `counselor${runId}@test.com`;
    const title = 'Sir';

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
    await form.getByText('Counselor', { exact: true }).click();
    await next.click();

    // Screen 2: Did this counselor attend an event?
    await expect(form.getByRole('group', { name: 'Did this counselor attend an event?' })).toBeVisible();
    await form.getByText('No', { exact: true }).click();
    await next.click();

    // Screen 3: Counselor Email
    await form.getByRole('textbox', { name: 'Counselor Email' }).fill(email);
    await next.click();

    // Screen 4: Name + Verify Email (Email is prefilled and read-only)
    await form.getByRole('textbox', { name: 'First Name' }).fill(firstName);
    await form.getByRole('textbox', { name: 'Last Name' }).fill(lastName);
    await expect(form.getByRole('textbox', { name: 'Email', exact: true })).toHaveValue(email);
    await form.getByRole('textbox', { name: 'Verify Email' }).fill(email);
    await next.click();

    // Screen 5: Title + High School/College/Organization lookup
    await form.getByRole('textbox', { name: 'Title' }).fill(title);
    const orgLookup = form.locator('input[id$="_myinput"]');
    await orgLookup.click();
    await orgLookup.pressSequentially('Camden', { delay: 100 });
    await form.getByText(ORGANIZATION).first().click();
    await next.click();

    // Confirmation
    await expect(page.getByText('Contact created successfully')).toBeVisible({ timeout: 30000 });
    console.log(`Created Counselor Contact: ${firstName} ${lastName} <${email}>`);

    // View Contacts opens the Recent Data Entry Form Updates list in a new tab
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('link', { name: 'View Contacts' }).click();
    const contactsPage = await popupPromise;
    await contactsPage.waitForURL(/\/lightning\/o\/Contact\/list/, { timeout: 60000 });
    await expect(contactsPage.getByRole('link', { name: `${firstName} ${lastName}` })).toBeVisible({ timeout: 30000 });

    // Search the list for the Contact just created and open it
    const fullName = `${firstName} ${lastName}`;
    const listSearch = contactsPage.getByRole('searchbox', { name: 'Search this list...' });
    await listSearch.fill(fullName);
    await listSearch.press('Enter');
    const contactLink = contactsPage.getByRole('link', { name: fullName, exact: true });
    await expect(contactLink).toBeVisible({ timeout: 30000 });
    await contactLink.click();
    await contactsPage.waitForURL(/\/lightning\/r\/(Contact\/)?003\w+\/view/, { timeout: 60000 });

    // Expand the related lists ("Show All (n)" - count varies per record)
    await contactsPage.getByRole('link', { name: /^Show All \(\d+\)$/ }).click();
  });
});
