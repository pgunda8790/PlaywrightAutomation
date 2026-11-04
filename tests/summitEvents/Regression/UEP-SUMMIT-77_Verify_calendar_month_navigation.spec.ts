import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

test.describe('Summit Events Calendar', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // Scoped to Previous/Next month navigation, the only calendar controls this
  // suite has confirmed locators for (previousMonthButton/nextMonthButton/
  // monthYearHeading, already proven live by navigateCalendarToMonth). A
  // "Today" button is named in this TCN's sheet description but has no
  // confirmed locator anywhere in this suite — adding it needs a live
  // inspection pass rather than a guessed selector.
  test('[UEP-SUMMIT-77] Verify Previous and Next month navigation on the calendar', async ({ page }) => {
    const register = new summitRegistrationPage(page, registerData);

    await reactivateSummitEvent(registerData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    // Pages the calendar to the event's own month/year first, so the
    // starting point for Next/Previous below is deterministic.
    await verifyEventAvailabilityAndDate(page, register, registerData);

    const startingMonthYear = (await register.monthYearHeading.innerText()).trim();

    await register.nextMonthButton.click();
    await page.waitForTimeout(1000);
    const afterNext = (await register.monthYearHeading.innerText()).trim();
    expect(afterNext, 'Month heading should change after clicking Next month').not.toBe(startingMonthYear);

    await register.previousMonthButton.click();
    await page.waitForTimeout(1000);
    const afterPrevious = (await register.monthYearHeading.innerText()).trim();
    expect(afterPrevious, 'Clicking Previous month should return to the original month').toBe(startingMonthYear);
  });

});
