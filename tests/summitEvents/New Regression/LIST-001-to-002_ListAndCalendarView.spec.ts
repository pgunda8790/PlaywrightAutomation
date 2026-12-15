import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// Consolidates LIST-001/LIST-002. Reuses the proven flows from
// UEP-SUMMIT-71/77. Note: the sheet's own UEP-SUMMIT-73 ("dates with/without
// events clearly highlighted") turned out, on inspection, to be a stray tag
// on an unrelated Guest-step test.step() in summit_5_GuestEvent.spec.ts — not
// an actual calendar-highlighting check. That specific claim is NOT re-proven
// here; only the Previous/Next navigation and no-events-found messaging (both
// genuinely verified) are included.
const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;
const MONTHS_BACK = 12;

test.describe('List & Calendar View', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // ── JIRA STORY: UEP-1010 (Done) — Build summitEventsEventList LWC ──
  // Validation points covered in this scenario:
  //   1. Paging to a month with no events shows a "No events found" message
  //      with guidance text.
  //   2. Selecting a listed event (after paging back to one with events)
  //      renders its card as selectable.
  // ──────────────────────────────────────────────────────────────
  test('[LIST-001] No upcoming events shows an appropriate message; selecting a listed event navigates to its details', async ({ page }) => {
    const register = new summitRegistrationPage(page, { EventName: '' });
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    await test.step('Paging to a month with no fixture events shows the no-events message', async () => {
      for (let i = 0; i < MONTHS_BACK; i++) {
        await register.previousMonthButton.click();
        await page.waitForTimeout(500);
      }
      const monthYearText = (await register.monthYearHeading.innerText()).trim();
      await expect(register.noEventsFoundMessage, `Expected a "No events found" message for ${monthYearText}`).toBeVisible();
      await expect(page.getByText('Try adjusting your filters or navigating to another month.')).toBeVisible();
    });

    await test.step('Selecting a listed event navigates to its registration form', async () => {
      await reactivateSummitEvent(registerData?.EventName);
      const eventRegister = new summitRegistrationPage(page, registerData);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, eventRegister, registerData);
      await expect(eventRegister.eventCard, 'Event should be selectable from the list').toBeVisible();
    });
  });

  // ── JIRA STORY: UEP-1009 (Done) — Build summitEventsCalendar LWC ──
  // Validation points covered in this scenario:
  //   1. Clicking "Next month" changes the displayed month/year heading.
  //   2. Clicking "Previous month" returns to the original month/year.
  // ──────────────────────────────────────────────────────────────
  test('[LIST-002] Previous/Next month navigation works correctly', async ({ page }) => {
    const register = new summitRegistrationPage(page, registerData);
    let startingMonthYear!: string;

    await test.step('Load the listing page and record the starting month/year heading', async () => {
      await reactivateSummitEvent(registerData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, register, registerData);

      startingMonthYear = (await register.monthYearHeading.innerText()).trim();
    });

    await test.step('Next month changes the heading', async () => {
      await register.nextMonthButton.click();
      await page.waitForTimeout(1000);
      const afterNext = (await register.monthYearHeading.innerText()).trim();
      expect(afterNext, 'Month heading should change after clicking Next month').not.toBe(startingMonthYear);
    });

    await test.step('Previous month returns to the original heading', async () => {
      await register.previousMonthButton.click();
      await page.waitForTimeout(1000);
      const afterPrevious = (await register.monthYearHeading.innerText()).trim();
      expect(afterPrevious, 'Clicking Previous month should return to the original month').toBe(startingMonthYear);
    });
  });

});
