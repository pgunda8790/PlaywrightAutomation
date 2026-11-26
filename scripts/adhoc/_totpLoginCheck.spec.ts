import { test, expect } from '@playwright/test';
import { generate } from 'otplib';
import { LoginPage } from '../../pages/loginPage';

// Scratch/dev tool: fully automated interactive login (username -> password ->
// TOTP verification -> forced "Create a Passkey" step) using a Chromium virtual
// WebAuthn authenticator (via CDP) to satisfy passkey creation without any real
// hardware or org policy change. Not part of the real suite.
//
// Driven by TARGET_ENV (set via TEST_ENV, see playwright.config.ts) so the same
// script works for any sandbox that fronts login with test.salesforce.com +
// TOTP/passkey, e.g.:
//   TEST_ENV=uepdevint npx playwright test tests/_totpLoginCheck.spec.ts --headed --project=chromium
//   TEST_ENV=ueptest   npx playwright test tests/_totpLoginCheck.spec.ts --headed --project=chromium
// Requires SF_<ENV>_USERNAME, SF_<ENV>_PASSWORD, and SF_<ENV>_TOTP_SECRET in .env.
const envKey = (process.env.TARGET_ENV || 'uepdevint').toUpperCase();
const envVar = (suffix: string): string => {
  const name = `SF_${envKey}_${suffix}`;
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name} in .env for TARGET_ENV="${envKey.toLowerCase()}".`);
  }
  return value;
};

test(`TOTP login completes end-to-end via virtual WebAuthn authenticator (${envKey.toLowerCase()})`, async ({ page, context }) => {
  test.setTimeout(60000);

  const client = await context.newCDPSession(page);
  await client.send('WebAuthn.enable');
  const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  console.log('Virtual authenticator added:', authenticatorId);

  const login = new LoginPage(page);

  await page.goto(process.env.LoginURL || 'https://test.salesforce.com/');

  const usernameToggle = page.getByRole('button', { name: 'Log In with Username' });
  if (await usernameToggle.isVisible({ timeout: 5000 }).catch(() => false)) {
    await usernameToggle.click();
  }

  await login.username.fill(envVar('USERNAME'));
  await login.loginSandbox.click();

  // Some orgs/accounts default to a passkey-first challenge ("Log In With a
  // Passkey") when a passkey is already registered, skipping the password
  // field entirely. Fall back to password login when that screen appears.
  const useMyPasswordLink = page.getByRole('link', { name: 'Log in with a password.' });
  if (await useMyPasswordLink.isVisible({ timeout: 8000 }).catch(() => false)) {
    console.log('Passkey-first screen shown — falling back to password login...');
    await useMyPasswordLink.click();
  }

  await login.password.waitFor({ state: 'visible', timeout: 15000 });
  await login.password.fill(envVar('PASSWORD'));
  await login.loginSandbox.click();

  await page.waitForLoadState('domcontentloaded');

  const code = await generate({ secret: envVar('TOTP_SECRET') });
  console.log('Generated TOTP code:', code);

  const codeInput = page.locator('#tc');
  await codeInput.waitFor({ state: 'visible', timeout: 15000 });
  await codeInput.fill(code);
  await page.locator('#save').click();

  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(2000);
  console.log('URL after TOTP verification:', page.url());

  const createPasskeyButton = page.locator('#savebtn');
  if (await createPasskeyButton.isVisible({ timeout: 10000 }).catch(() => false)) {
    console.log('Passkey creation screen shown — completing via virtual authenticator...');
    await createPasskeyButton.click();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(3000);
  } else {
    console.log('No passkey creation screen shown.');
  }

  console.log('Final URL:', page.url());
  await page.screenshot({ path: `test-results/_totp-webauthn-final-${envKey.toLowerCase()}.png`, fullPage: true });

  await page.pause();

  expect(page.url()).not.toContain('identity/verification');
  expect(page.url()).not.toContain('identity/webauthn');
});
