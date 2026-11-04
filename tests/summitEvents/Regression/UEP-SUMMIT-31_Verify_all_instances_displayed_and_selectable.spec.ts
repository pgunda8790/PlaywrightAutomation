import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, openMultiLevelRegistrationForm } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft, getSummitEventInstanceRows } from '../../../utils/summitHelpers/summitEventSetupHelper';

const EVENT_NAME = 'Multi-Level Event Automation';

// Escapes regex metacharacters in an instance title before dropping it into a
// RegExp — titles are plain fixture text today, but this keeps the date-
// presence check below correct if that ever changes.
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(EVENT_NAME);
  });

  test('[UEP-SUMMIT-01] Multi-Level Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(EVENT_NAME);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-31] Verify all event instances are displayed with date and time and are selectable', async ({ page }) => {
    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openMultiLevelRegistrationForm(page, register);

    const instanceRows = getSummitEventInstanceRows(EVENT_NAME);
    expect(instanceRows.length).toBeGreaterThan(0);

    for (const row of instanceRows) {
      const title = row.Instance_Title__c;
      // Accessible name is "<title>, <M/D/YYYY>, <time+tz>, $<fee>" (confirmed
      // live 2026-10-28) — requiring the date pattern right after the title
      // confirms date/time are actually rendered, not just the bare name.
      const checkboxWithDate = page.getByRole('checkbox', {
        name: new RegExp(`^${escapeRegExp(title)}, \\d{1,2}/\\d{1,2}/\\d{4}, `),
      });
      await expect(checkboxWithDate, `Instance "${title}" is not shown with a date/time`).toBeVisible();
      await expect(checkboxWithDate, `Instance "${title}" checkbox is not selectable`).toBeEnabled();
    }
  });

});
