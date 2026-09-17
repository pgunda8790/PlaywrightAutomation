import { Page, Locator } from '@playwright/test';
import { generate } from 'otplib';
import { getSFAccessToken } from './sfJwtAuth';

// Resolves as soon as `locator` becomes visible (tagging the result so a
// caller can race several locators and learn which one won). Never rejects —
// resolves to null once `timeout` elapses with nothing found. NOTE:
// locator.isVisible({timeout}) is NOT a substitute for this: per Playwright's
// own types that timeout is deprecated/ignored and isVisible checks the DOM
// instantly, which is too early here since Salesforce's redirect to the
// challenge screen is a client-side transition that hasn't happened yet right
// after 'domcontentloaded'.
function waitTagged<T extends string>(locator: Locator, tag: T, timeout: number): Promise<T | null> {
  return locator.waitFor({ state: 'visible', timeout }).then(() => tag).catch(() => null);
}

// Some orgs/accounts enforce a step-up "Verify Your Identity" authenticator
// challenge even on a JWT-established (frontdoor.jsp) session — e.g. ueptest's
// automation account, once a TOTP authenticator was enrolled on it. The
// challenge can appear more than once (e.g. again when a specific app is
// opened), so this races it against the App Launcher — the standard Lightning
// Experience header button present once truly logged in — and loops until
// whichever wins is "logged in", solving the challenge with the same TOTP
// secret used for interactive logins (SF_<TARGET_ENV>_TOTP_SECRET in .env)
// each time it wins instead.
async function resolveIdentityVerificationChallenges(page: Page): Promise<void> {
  const codeInput = page.getByRole('textbox', { name: 'Verification Code' });
  const appLauncher = page.locator("//button[@title='App Launcher']");

  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await Promise.race([
      waitTagged(codeInput, 'challenge', 25000),
      waitTagged(appLauncher, 'loggedIn', 25000),
    ]);

    if (result !== 'challenge') return; // 'loggedIn', or neither showed up — nothing left to do here

    const envKey = (process.env.TARGET_ENV || '').toUpperCase();
    const secret = envKey ? process.env[`SF_${envKey}_TOTP_SECRET`] : undefined;
    if (!secret) {
      throw new Error(
        `Salesforce is asking to verify identity for TARGET_ENV="${process.env.TARGET_ENV}" but no SF_${envKey}_TOTP_SECRET is set in .env.`
      );
    }

    console.log('Identity verification challenge shown — submitting TOTP code...');
    const code = await generate({ secret });
    await codeInput.fill(code);
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await page.waitForLoadState('domcontentloaded');
  }
}

export async function loginSF(page:Page) {
  const accessToken = await getSFAccessToken();
  await page.goto(
    `${process.env.orgURL}/secur/frontdoor.jsp?sid=${accessToken}`
  );
  await page.waitForLoadState('domcontentloaded');
  await resolveIdentityVerificationChallenges(page);
  console.log('Logged into Salesforce via JWT ✅');
}