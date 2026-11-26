import { test } from '@playwright/test';
import { loginSF } from '../../utils/auth';

// Scratch/dev tool: logs in (same JWT bearer session every other spec uses)
// and drives Setup to the "Integration automation" External Client App so we
// can read its OAuth policies (Client Credentials Flow enabled? Run As user?
// etc.) straight from the org instead of guessing. Not part of the real suite.
//
//   TEST_ENV=ueptest npx playwright test tests/_checkEcaConfig.spec.ts --headed --project=chromium

test('inspect External Client App - Integration automation OAuth config (ueptest)', async ({ page }) => {
  test.setTimeout(120000);

  await loginSF(page);

  await page.goto(`${process.env.orgURL}/lightning/setup/SetupOneHome/home`);
  await page.waitForLoadState('domcontentloaded');

  const quickFind = page.locator('input[placeholder="Quick Find"]').first();
  await quickFind.waitFor({ state: 'visible', timeout: 20000 });
  await quickFind.click();
  await quickFind.pressSequentially('External Client Apps', { delay: 80 });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: 'test-results/_eca-01-quickfind.png', fullPage: true });

  const navLink = page.getByRole('link', { name: /External Client Apps/i }).first();
  const navFound = await navLink.waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
  console.log('Quick Find nav link for "External Client Apps" found:', navFound);

  if (navFound) {
    await navLink.click();
    await page.waitForTimeout(1500);

    const appManagerLink = page.getByRole('link', { name: /^App Manager$/i }).first();
    const appManagerFound = await appManagerLink.waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
    console.log('App Manager sub-nav link found:', appManagerFound);

    if (appManagerFound) {
      await appManagerLink.click();
      await page.waitForLoadState('domcontentloaded');
    }
    await page.waitForTimeout(5000);
    await page.screenshot({ path: 'test-results/_eca-02-top.png', fullPage: false });

    const oauthPoliciesToggle = page.getByText('OAuth Policies', { exact: true }).first();
    const oauthToggleFound = await oauthPoliciesToggle.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
    console.log('OAuth Policies section header found:', oauthToggleFound);

    if (oauthToggleFound) {
      await oauthPoliciesToggle.scrollIntoViewIfNeeded();
      await oauthPoliciesToggle.click();
      await page.waitForTimeout(1500);
    }

    const clientCredsText = page.getByText(/client credentials/i).first();
    const clientCredsFound = await clientCredsText.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false);
    console.log('"Client Credentials" text found on this page:', clientCredsFound);
    if (clientCredsFound) {
      await clientCredsText.scrollIntoViewIfNeeded();
    }
    await page.waitForTimeout(1000);
    await page.screenshot({ path: 'test-results/_eca-03-appdetail.png', fullPage: true });
  }

  console.log('Final URL:', page.url());
});
