import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  openMultiLevelRegistrationForm,
  selectMultiLevelInstances,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft, getSummitEventInstanceRows } from '../../../utils/summitHelpers/summitEventSetupHelper';

const EVENT_NAME = 'Multi-Level Event Automation';

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(EVENT_NAME);
  });

  test('[UEP-SUMMIT-01] Multi-Level Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(EVENT_NAME);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-11] Verify selecting a large number of instances completes without errors or incorrect data', async ({ page }) => {
    test.setTimeout(90000);
    await reactivateSummitEvent(EVENT_NAME);
    const registerData = {
      EventName: EVENT_NAME,
      FirstName: 'Priya',
      LastName: 'Nair',
      Email: makeUniqueEmail('priyanair_summit11@bu.edu'),
    };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openMultiLevelRegistrationForm(page, register);

    const allInstanceTitles = getSummitEventInstanceRows(EVENT_NAME).map((row) => row.Instance_Title__c);
    expect(allInstanceTitles.length).toBeGreaterThan(1);

    const expectedTotal = getSummitEventInstanceRows(EVENT_NAME)
      .reduce((sum, row) => sum + Number(row.Event_Fee_Override__c), 0);

    const startedAt = Date.now();
    await selectMultiLevelInstances(register, allInstanceTitles);

    // Functional correctness at scale, not a strict perf benchmark (flaky
    // across environments/CI) — the button label's own instance count and the
    // running total are the real signal that every selection registered
    // correctly rather than dropping/duplicating one under load.
    const continueButton = page.getByRole('button', { name: `Register for ${allInstanceTitles.length} Events` });
    await expect(continueButton, 'Continue button never reflected all selected instances').toBeVisible({ timeout: 20000 });

    // "Total for selected events:" and its "$<amount>" are separate DOM text
    // nodes (confirmed live) — read the whole step's text rather than one
    // narrowly-matched element.
    const stepText = await page.locator('main').innerText();
    expect(stepText, `Running total does not reflect all ${allInstanceTitles.length} selected instances:\n${stepText}`).toContain(
      `$${expectedTotal.toFixed(2)}`
    );

    console.log(`Selected ${allInstanceTitles.length} instances in ${Date.now() - startedAt}ms`);
  });

});
