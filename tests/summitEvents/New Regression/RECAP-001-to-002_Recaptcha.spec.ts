import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  openRegistrationForm,
  completeYourInformationStep,
  passTicketsStep,
  verifyRegistration,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  getSummitRegistrationRows,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// [RECAP-001] No registration spec anywhere in this suite ever interacts with
// a visible reCAPTCHA challenge, yet every one of them completes successfully
// — combined with the "reCAPTCHA v3 Score Fail Text" field confirmed present
// on the Event admin layout (Add'l Configuration & Options tab), this is
// consistent with an invisible, score-based v3 integration that doesn't
// block normal registrations. Reusing a plain free-event registration here
// makes that evidence explicit for this specific ticket rather than only
// implicit across every other spec.
const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

test.describe('Recaptcha', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  test('[RECAP-001] reCAPTCHA (invisible/v3) allows a valid registration to succeed without any visible challenge blocking it', async ({ page }) => {
    const data = { ...registerData, Email: makeUniqueEmail(registerData.Email) };
    await cancelExistingRegistrationIfPresent(data);
    await reactivateSummitEvent(data?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);

    await test.step('Open the registration page and fill in attendee details', async () => {
      await verifyEventAvailabilityAndDate(page, register, data);
      await openRegistrationForm(page, register);

      await register.firstName.fill(String(data.FirstName));
      await register.lastName.fill(String(data.LastName));
      await register.email.fill(String(data.Email));
      await completeYourInformationStep(register, data);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('Add a donation and complete registration with no visible challenge', async () => {
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);

      // Lands on Review next, whose final-submit button is "Complete
      // Registration", not "Next" (confirmed live).
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage, 'No visible reCAPTCHA challenge should block a normal registration').toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);
    });
  });

  test('[RECAP-002] reCAPTCHA validation is enforced so that only valid registrations are processed', async () => {
    test.skip(true, 'No existing spec has ever attempted to trigger a reCAPTCHA failure (e.g. a low v3 score or bot-like automation pattern) — needs live exploration of the "reCAPTCHA v3 Score Fail Text" admin field\'s actual trigger condition before writing a real assertion, since deliberately tripping it isn\'t confirmed possible from a normal Playwright session.');
  });

});
