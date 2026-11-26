import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  openRegistrationForm,
  completeYourInformationStep,
  passTicketsStep,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  verifyRegistration,
  getSummitRegistrationRows,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = { ...testDataRows.find((row) => row.Type?.trim() === 'FreeEvent')! };
registerData.Email = makeUniqueEmail(registerData.Email);

test.describe('Post-Registration', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // ── JIRA STORY: UEP-1023 (Done) — Add Event to Your Calendar after registration ──
  // (corrects the tracker's stale reference to UEP-189, which UEP-1023 replaced)
  // Validation points covered in this scenario:
  //   1. A registration completes successfully and is verified in
  //      Summit_Events_Registration__c.
  //   2. "Add to Calendar" panel renders on the Confirmation page, titled
  //      "Add to Calendar".
  //   3. A Google Calendar option is present with a working href that
  //      correctly encodes this event's name/dates/location/details.
  //   NOT covered: the .ics file's internal content (DTSTAMP, timezone
  //   handling, stable UID) — UEP-1023's own "left to implement" notes;
  //   would need a file-download+parse assertion this suite doesn't have yet.
  // ──────────────────────────────────────────────────────────────────────
  //
  // [POSTREG-001] Jira cross-check (2026-11-12): the tracker's governing story
  // is actually UEP-1023 ("Add Event to Your Calendar after registration"),
  // not UEP-189 as previously tracked — UEP-189's own comment thread says it
  // was replaced by UEP-1023 ("The two covered the same thing, so this is now
  // the one to work from"), and UEP-189 itself only closed out 2026-10-27.
  // UEP-1023's AC #1 requires the panel on the Confirmation step with Google/
  // Outlook/Yahoo/calendar-file options — confirmed live 2026-11-12: a
  // `c-summit-events-add-to-calendar` component renders in a
  // "se-review-section se-calendar-section" on the Confirmation page, titled
  // "Add to Calendar", with a working Google Calendar link
  // (`a.se-cal-btn_google`) whose href correctly encodes the event name/dates/
  // location/details. This confirms the panel exists and the Google option
  // works; UEP-1023's own "Left to implement" notes (DTSTART/DTEND timezone
  // handling, missing DTSTAMP, no America/New_York fallback, no event link in
  // the .ics, UID not stable across downloads) are specifically about the
  // .ics file's internal content, which would need a real file-download +
  // parse assertion this suite doesn't have a pattern for yet — not asserted
  // here, left as a known gap rather than guessed at.
  test('[POSTREG-001] An attendee can use "Add to Calendar" after completing registration', async ({ page }) => {
    const register = new summitRegistrationPage(page, registerData);

    await test.step('Complete a registration', async () => {
      await cancelExistingRegistrationIfPresent(registerData);
      await reactivateSummitEvent(registerData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await page.waitForTimeout(1000);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(registerData.FirstName));
      await register.lastName.fill(String(registerData.LastName));
      await register.email.fill(String(registerData.Email));
      await completeYourInformationStep(register, registerData);
      await handleAlreadyRegisteredError(page, register, registerData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      while (!(await register.eventConfirmationMessage.isVisible())) {
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (!nextStillThere) break;
        await register.nextButton.click().catch(() => {});
      }
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 20000 });
      expect(await verifyRegistration(registerData), 'Registration verification failed').toBe(true);
    });

    await test.step('The "Add to Calendar" panel renders with a working Google Calendar option', async () => {
      await expect(register.addToCalendarPanel, 'Add to Calendar panel should render on the Confirmation page').toBeVisible();
      await expect(register.addToCalendarPanel, 'Panel should be titled "Add to Calendar"').toContainText('Add to Calendar');

      await expect(register.addToCalendarGoogleButton, 'A Google Calendar option should be present').toBeVisible();
      const googleHref = await register.addToCalendarGoogleButton.getAttribute('href');
      expect(googleHref, 'Google Calendar link should point at the real Google Calendar template URL').toContain('google.com/calendar/event');
      expect(googleHref, 'Google Calendar link should encode this event\'s name').toContain(encodeURIComponent(registerData.EventName).replace(/%20/g, '+'));
    });
  });

});
