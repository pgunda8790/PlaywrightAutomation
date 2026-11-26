import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  openRegistrationForm,
  completeYourInformationStep,
  passTicketsStep,
  addGuests,
  selectGuestCount,
  verifyRegistration,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  verifyAllRequiredFieldErrors,
  getSummitRegistrationRows,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// Consolidates GUEST-001 .. GUEST-005. Reuses the proven flows from
// summit_5_GuestEvent.spec.ts (UEP-SUMMIT-36/04/48/73/76) and
// summit_6_AllFeatures.spec.ts (UEP-SUMMIT-02/04/79).
const testDataRows = getSummitRegistrationRows();
const guestBase = testDataRows.find(row => row.Type?.trim() === 'GuestEvent')!;
const allFeaturesBase = testDataRows.find(row => row.Type?.trim() === 'allEventFeatures')!;

test.describe('Guest Registration', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(guestBase?.EventName);
    await markSummitEventDraft(allFeaturesBase?.EventName);
  });

  test('Summit Events need to be created', async () => {
    await ensureSummitEventReady(guestBase?.EventName);
    await ensureSummitEventReady(allFeaturesBase?.EventName);
  });

  // ── JIRA STORY: UEP-1014 (Done) — Build summitEventsGuestRegistration LWC ──
  // Validation points covered in this scenario:
  //   1. [GUEST-001] The Guest step renders for a guest-enabled event.
  //   2. [GUEST-002] Registration completes successfully with 0 guests added.
  // ──────────────────────────────────────────────────────────────
  //
  // [GUEST-001] "Configure Guest Registration" is confirmed by the Guest step
  // actually rendering during registration — same signal DON-003 uses for
  // "Donation is configured". Folded into GUEST-002 below rather than a
  // separate full registration run.
  test('[GUEST-001][GUEST-002] Guest step is displayed for a guest-enabled event, and registration completes successfully when no guests are added', async ({ page }) => {
    const data = { ...guestBase, Email: makeUniqueEmail(guestBase.Email) };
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
      // completeYourInformationStep already clicks Next internally (confirmed
      // live: a second manual click here skips straight past the active
      // "Guests" step to "Tickets", since this event requires no guest action
      // when 0 guests are selected) — do NOT click Next again before checking
      // guestStep below.
      await completeYourInformationStep(register, data);
      await handleAlreadyRegisteredError(page, register, data);
      await expect(register.donationAmount, 'This event has no donation configured').not.toBeVisible();
    });

    await test.step('[GUEST-001] Verify the Guest step is configured and shown', async () => {
      await expect(register.guestStep, 'Guest Registration should be configured/shown for this event').toBeVisible();
      await register.nextButton.click();
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('[GUEST-002] Complete registration with no guests added', async () => {
      // Same Review -> "Complete Registration" step GUEST-003 needs for this
      // same fixture — Next alone doesn't reach Confirmation from Review.
      while (!(await register.eventConfirmationMessage.isVisible())) {
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (!nextStillThere) break;
        await register.nextButton.click();
      }
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-1014 (Done) — Build summitEventsGuestRegistration LWC (required fields) ──
  // Validation points covered in this scenario:
  //   1. Next is blocked with required-field errors before any guest field
  //      is filled.
  //   2. Relationship-to-registrant field is marked aria-required="true".
  //   3. Filling guest details (First/Last/Relationship) clears the errors
  //      and allows registration to complete successfully.
  // ──────────────────────────────────────────────────────────────
  test('[GUEST-003] Mandatory fields are enforced during Guest Registration', async ({ page }) => {
    const data = { ...guestBase, Email: makeUniqueEmail(guestBase.Email) };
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
      await handleAlreadyRegisteredError(page, register, data);
    });

    const guestCard = page.locator("//h4[text()='Guest 1']/ancestor::div[@class='se-guest-card']");
    const relationshipButton = guestCard.locator("//button[@aria-label='Relationship to registrant']");

    await test.step('Verify required guest fields are enforced before any guest is added', async () => {
      await expect(register.guestStep).toBeVisible();
      await register.noOfGuests.click();
      await page.waitForTimeout(1000);
      await register.totalGuests.click();
      await register.nextButton.click();
      await verifyAllRequiredFieldErrors(page);

      await expect(relationshipButton, 'Relationship field should be required').toBeVisible();
      await expect(relationshipButton).toHaveAttribute('aria-required', 'true');
    });

    await test.step('Add guest details and complete registration', async () => {
      await addGuests(page, data);
      await expect(relationshipButton).toContainText(String(data?.GuestDetails?.split(',')[3] ?? ''));
      await register.nextButton.click();

      // The Review step's final-submit button is "Complete Registration", not
      // "Next" (confirmed live) — the loop below only clicks Next through
      // whatever steps precede Review, then falls through to the explicit
      // completeRegistrationButton click once Next stops being found.
      while (!(await register.eventConfirmationMessage.isVisible())) {
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (!nextStillThere) break;
        await register.nextButton.click();
      }
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 30000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-1014 (Done) — Build summitEventsGuestRegistration LWC (required questions) ──
  // Validation points covered in this scenario:
  //   1. Each guest card shows its own First Name/Last Name/Relationship
  //      questions.
  //   2. The Relationship-to-registrant question is marked required for
  //      every guest card (not just the first).
  // ──────────────────────────────────────────────────────────────
  //
  // [GUEST-004] Required questions configured for guest registration are
  // visible — "allEventFeatures" is the fixture with per-guest required
  // questions (First Name/Last Name/Relationship) configured.
  test('[GUEST-004] Required questions configured for guest registration are visible to the user', async ({ page }) => {
    const data = { ...allFeaturesBase, Email: makeUniqueEmail(allFeaturesBase.Email) };
    await cancelExistingRegistrationIfPresent(data);
    await reactivateSummitEvent(data?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);

    await test.step('Open the registration page and fill in attendee details', async () => {
      await verifyEventAvailabilityAndDate(page, register, data);
      await openRegistrationForm(page, register);
      await register.firstName.fill(data.FirstName);
      await register.lastName.fill(data.LastName);
      await register.email.fill(data.Email);
      // Confirmed live: for "All Features Event Automation" the step order is
      // Your Information -> Guests -> Sessions -> Tickets -> Donation -> Billing
      // -> Review -> Confirmation — Guests comes immediately after Information,
      // not after Tickets/Donation as an older reference (summit_6_AllFeatures,
      // predating the 2026-10 wizard redesign) assumed.
      await completeYourInformationStep(register, data);
      await handleAlreadyRegisteredError(page, register, data);
    });

    const guestCount = Number(data.GuestCount) || (data.GuestDetails?.split('|').length ?? 0);

    await test.step('Verify required guest questions are visible for each guest', async () => {
      await expect(register.guestStep).toBeVisible();
      await register.noOfGuests.click();
      expect(guestCount, 'Test data must define GuestCount or GuestDetails').toBeGreaterThan(0);
      await selectGuestCount(page, guestCount);

      for (let i = 1; i <= guestCount; i++) {
        const guestCard = page.locator(`//h4[text()='Guest ${i}']/ancestor::div[@class='se-guest-card']`);
        await expect(guestCard, `Guest ${i} card should be visible`).toBeVisible();
        await expect(guestCard.locator("//label[normalize-space(text())='First Name']"), `Guest ${i} "First Name" question should be visible`).toBeVisible();
        await expect(guestCard.locator("//label[normalize-space(text())='Last Name']"), `Guest ${i} "Last Name" question should be visible`).toBeVisible();
        const relationshipButton = guestCard.locator("//button[@aria-label='Relationship to registrant']");
        await expect(relationshipButton, `Guest ${i} "Relationship to registrant" question should be visible`).toBeVisible();
        await expect(relationshipButton, `Guest ${i} "Relationship to registrant" question should be required`).toHaveAttribute('aria-required', 'true');
      }
    });

    await test.step('Add guest details and proceed', async () => {
      await addGuests(page, data);
      await register.nextButton.click();
    });
  });

  // ── JIRA STORY: UEP-1014 (Done) — Build summitEventsGuestRegistration LWC (invalid data) ──
  // Validation points: NOT AUTOMATED. No existing spec exercises invalid
  // (vs. missing) guest-field input, and the guest form's fields don't
  // obviously accept a value that would even BE invalid without a live
  // exploration pass.
  // ──────────────────────────────────────────────────────────────
  //
  // [GUEST-005] Genuinely not yet automated — no existing spec exercises
  // invalid-data error handling during Guest Registration (e.g. an
  // unexpected value in a guest field). Needs live exploration of what
  // invalid input actually looks like for the guest fields (First/Last/
  // Relationship are already covered as "required" above; what else can even
  // be entered invalidly isn't established) before writing a real assertion.
  test('[GUEST-005] Appropriate error handling occurs when invalid data is provided during Guest Registration', async () => {
    test.skip(true, 'Needs live exploration first: no existing spec covers invalid (as opposed to missing) guest-field input, and the guest form\'s fields (First/Last Name, Relationship dropdown) don\'t obviously accept a value that would even BE invalid without a live check of exact validation behavior.');
  });

});
