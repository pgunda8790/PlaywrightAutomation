import { test, expect } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';

// Scratch/dev tool: checks the plain JWT bearer -> frontdoor.jsp login flow
// as it existed before resolveIdentityVerificationChallenges() was added to
// utils/auth.ts's loginSF() (see git history), i.e. no TOTP step-up handling
// at all. Use this to see whether ueptest's automation account still gets
// dropped straight into Lightning on a JWT-established session, or whether
// it now stalls on the "Verify Your Identity" challenge. Not part of the
// real suite.
//
//   TEST_ENV=ueptest npx playwright test tests/_jwtLoginCheck.spec.ts --headed --project=chromium

const envKey = (process.env.TARGET_ENV || 'ueptest').toUpperCase();

test(`JWT bearer login only, no TOTP handling (${envKey.toLowerCase()})`, async ({ page }) => {
  test.setTimeout(60000);

  const accessToken = await getSFAccessToken();
  await page.goto(`${process.env.orgURL}/secur/frontdoor.jsp?sid=${accessToken}`);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(5000);

  console.log('URL after frontdoor.jsp login:', page.url());
  await page.screenshot({ path: `test-results/_jwt-login-check-${envKey.toLowerCase()}.png`, fullPage: true });

  const codeInput = page.getByRole('textbox', { name: 'Verification Code' });
  const challengeShown = await codeInput.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);

  if (challengeShown) {
    console.log('Identity verification challenge WAS shown (TOTP would be required here).');
  } else {
    console.log('No identity verification challenge shown — logged straight in.');
  }

  expect(page.url()).not.toContain('login.jsp');
});
