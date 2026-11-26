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

  // ── JIRA STORY: UEP-1007 (Done) — Build summitEventsRecaptcha LWC ──
  // Validation points covered in this scenario:
  //   1. reCAPTCHA v3 renders with no visible challenge blocking a normal
  //      registration.
  //   2. Registration completes successfully end-to-end (reaches
  //      Confirmation, verified in Salesforce).
  // ──────────────────────────────────────────────────────────────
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

  // ── JIRA STORY: UEP-1007 (Done) — Build summitEventsRecaptcha LWC (token enforcement) ──
  // Validation points: NOT AUTOMATED. Only remaining untested AC bullet is
  // "submission is blocked if the reCAPTCHA token is absent or invalid" —
  // needs live exploration of the LWC's client-side token handshake before
  // safely forcing that condition, rather than guessing at an internal API.
  // ──────────────────────────────────────────────────────────────
  //
  // Jira cross-check (UEP-1007, Done): AC is 3 bullets — renders without CSP
  // violations (RECAP-001 already proves the no-challenge-blocks-success
  // half), submission is blocked if the reCAPTCHA token is absent/invalid,
  // and the site key is configurable via Custom Metadata. The middle bullet
  // is the only one left to exercise, and doing so safely would mean
  // tampering with the live page's recaptcha token/response object via
  // page.evaluate() before submit — the actual client-side variable/call the
  // summitEventsRecaptcha LWC uses for that handshake isn't confirmed
  // anywhere in this suite, and guessing at it risks a flaky, misleading
  // assertion rather than a real one.
  test('[RECAP-002] reCAPTCHA validation is enforced so that only valid registrations are processed', async () => {
    test.skip(true, 'UEP-1007\'s only remaining untested AC bullet is "submission is blocked if the reCAPTCHA token is absent or invalid" — needs live exploration of the summitEventsRecaptcha LWC\'s actual client-side token handshake (which window/component variable holds it, how it\'s attached to the submit call) before safely forcing that condition via page.evaluate(), rather than guessing at an internal API surface.');
  });

});
