import { test } from '@playwright/test';
import { loginSF } from '../../utils/auth';

// Scratch dev tool, not a real test — opens Salesforce already authenticated
// via the JWT bearer / frontdoor.jsp flow (bypasses interactive login and any
// passkey/MFA prompt entirely), then hands control to a human via page.pause()
// so manual steps from that point on can be recorded in the Inspector.
// Safe to delete once you're done recording.
test('Open Salesforce via JWT for manual recording', async ({ page }) => {
  test.setTimeout(0); // no timeout — stays open until you close the Inspector

  await loginSF(page);
  await page.pause();
});
