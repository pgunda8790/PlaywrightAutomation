import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';

// No event fixture/setup needed here — this just pages the calendar to a
// month none of this suite's fixture events are scheduled in (all of them
// cluster around "today", set up dynamically relative to the run date).
// Going back a full year is well beyond any of them.
const MONTHS_BACK = 12;

test.describe('Summit Events Calendar', () => {

  test('[UEP-SUMMIT-71] Verify an appropriate message is displayed when no events are found for a month', async ({ page }) => {
    // None of this test's locators are event-specific (previousMonthButton/
    // monthYearHeading/noEventsFoundMessage are all static) — the constructor
    // just needs a non-null object, nothing from it is actually read.
    const register = new summitRegistrationPage(page, { EventName: '' });

    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    for (let i = 0; i < MONTHS_BACK; i++) {
      await register.previousMonthButton.click();
      await page.waitForTimeout(500);
    }

    const monthYearText = (await register.monthYearHeading.innerText()).trim();

    // Screenshot confirmed live 2026-11-03: "No events found for <Month Year>"
    // as a bold heading, plus a lighter subtext line underneath.
    await expect(register.noEventsFoundMessage, `Expected a "No events found" message for ${monthYearText}`).toBeVisible();
    await expect(
      page.getByText('Try adjusting your filters or navigating to another month.'),
      'Expected the "Try adjusting your filters..." subtext alongside the no-events message'
    ).toBeVisible();
  });

});
