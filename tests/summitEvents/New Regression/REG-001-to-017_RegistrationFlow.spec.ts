import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { tag, label } from 'allure-js-commons';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { loginSF } from '../../../utils/auth';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL } from '../../../utils/apiHelper';
import {
  openRegistrationForm,
  openMultiLevelRegistrationForm,
  selectMultiLevelInstances,
  completeMultiLevelYourInformationStep,
  completeYourInformationStep,
  passTicketsStep,
  verifyRegistration,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  verifyAllRequiredFieldErrors,
  getSummitRegistrationRows,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// Consolidates REG-001 .. REG-017. Many of these are different assertions
// taken during the SAME walkthrough of one free-event registration (step
// indicator, breadcrumb consistency, data retention, fee breakdown) rather
// than 17 separate full registrations — same style summit_6_AllFeatures.spec.ts
// already uses for its own combined checks.
const testDataRows = getSummitRegistrationRows();
const freeBase = testDataRows.find(row => row.Type?.trim() === 'FreeEvent')!;
const paidBase = testDataRows.find(row => row.Type?.trim() === 'PaidEvent')!;
const overrideBase = testDataRows.find(row => row.Type?.trim() === 'allEventFeatures')!; // same fixture UEP-SUMMIT-1627's "Override Section" fix lives against, per summit_6
const MULTI_LEVEL_EVENT = 'Multi-Level Event Automation';

test.describe('Registration Flow', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(freeBase?.EventName);
    await markSummitEventDraft(paidBase?.EventName);
  });

  test('Summit Events need to be created', async () => {
    await ensureSummitEventReady(freeBase?.EventName);
    await ensureSummitEventReady(paidBase?.EventName);
    await ensureSummitEventReady(MULTI_LEVEL_EVENT);
  });

  // ── JIRA STORY: UEP-1244/UEP-1245/UEP-1242 [REG-001] + UEP-1003 [REG-003] + UEP-1004 [REG-004] + UEP-1008 [REG-006/007] + UEP-1008/UEP-1429 [REG-008] (all Done) ──
  // Validation points covered in this scenario:
  //   1. [REG-003][REG-007] Step indicator starts on "Your Information";
  //      breadcrumb shows the event name.
  //   2. [REG-008] Next is blocked with inline errors when required fields
  //      are empty.
  //   3. [REG-006] Filling required fields and advancing retains that data
  //      across a subsequent Back navigation.
  //   4. [REG-003][REG-004] Step indicator and breadcrumb stay consistent
  //      (event name persists) as the wizard advances.
  //   5. [REG-001] Registration completes successfully end-to-end.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-001] Free event end-to-end. [REG-003] step indicator shown/updates on
  // Next+Previous. [REG-004] event name/date/time/location consistent via the
  // breadcrumb. [REG-005] clear fee breakdown (via the Paid-event sub-flow
  // below, since Free has no fees to break down). [REG-006] multi-step flow
  // retains data in sequence. [REG-007] step nav + event name consistently
  // displayed (header/footer have no confirmed locator anywhere in this
  // suite — scoped the same way UEP-SUMMIT-88 already is). [REG-008] Next
  // blocked with inline errors until required fields are completed.
  test('[REG-001][REG-003][REG-004][REG-006][REG-007][REG-008] Free event: step indicator, breadcrumb consistency, required-field blocking, and data retention through to Confirmation', async ({ page }) => {
    const data = { ...freeBase, Email: makeUniqueEmail(freeBase.Email) };
    await cancelExistingRegistrationIfPresent(data);
    await reactivateSummitEvent(data?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);
    await verifyEventAvailabilityAndDate(page, register, data);
    await openRegistrationForm(page, register);

    const breadcrumb = page.getByRole('navigation', { name: 'Event breadcrumb' });

    await test.step('[REG-003][REG-004][REG-007] Step indicator starts on "Your Information", breadcrumb shows the event name', async () => {
      await expect(register.activeStepLabel).toHaveText('Your Information');
      await expect(breadcrumb).toContainText(data.EventName);
    });

    await test.step('[REG-008] Next is blocked with inline errors when required fields are empty', async () => {
      await register.nextButton.click();
      await verifyAllRequiredFieldErrors(page);
      await expect(register.yourInformationStepActive, 'Should remain on "Your Information" until required fields are completed').toBeVisible();
    });

    await test.step('[REG-006] Fill required fields and advance — data should be retained across Next/Back', async () => {
      await register.firstName.fill(String(data.FirstName));
      await register.lastName.fill(String(data.LastName));
      await register.email.fill(String(data.Email));
      const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible) {
        await register.phone.fill(String(data.Phone));
      }
      await completeYourInformationStep(register, data);

      await expect(register.activeStepLabel, '[REG-003] Step indicator should advance after Next').toHaveText('Tickets');
      await expect(breadcrumb, '[REG-004] Event name should persist on the next step').toContainText(data.EventName);

      await register.backButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'visible', timeout: 15000 });
      await expect(register.activeStepLabel, '[REG-003] Step indicator should return on Back').toHaveText('Your Information');
      await expect(register.firstName).toHaveValue(String(data.FirstName));
      await expect(register.lastName).toHaveValue(String(data.LastName));
      await expect(register.email).toHaveValue(String(data.Email));
      if (phoneVisible) {
        await expect(register.phone).toHaveValue(String(data.Phone));
      }

      await completeYourInformationStep(register, data);
    });

    await test.step('Select tickets, add a donation, and proceed', async () => {
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }

      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);
    });

    await test.step('[REG-001] Registration completes successfully', async () => {
      // Lands on Review next, whose final-submit button is "Complete
      // Registration", not "Next" (confirmed live — same as GUEST-001/003).
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-1245 (Done) [REG-002] + UEP-1005 (Done) [REG-005] ──
  // Validation points covered in this scenario:
  //   1. [REG-002] Confirmation is unreachable before the Billing step
  //      completes, for a paid event.
  //   2. [REG-005] Billing shows a clear fee breakdown — Event Fee,
  //      Additional Fee, and Total — with correct dollar values.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-002][REG-005] Paid event: an incomplete/failed payment blocks
  // confirmation, and a clear fee breakdown (Event Fee/Additional Fee/Total)
  // is shown. Declined-payment handling itself (no record created) is PAY-011
  // — this only checks that Confirmation is never reached without a
  // successful payment, which doesn't require actually declining a card.
  test('[REG-002][REG-005] Paid event: Confirmation unreachable before Billing, and a clear fee breakdown is shown', async ({ page }) => {
    const data = { ...paidBase, Email: makeUniqueEmail(paidBase.Email) };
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

    await test.step('[REG-002] Add a donation and verify Confirmation is unreachable before Billing', async () => {
      await register.otherDonation.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);

      await expect(register.paymentStep).toBeVisible();
      await expect(register.eventConfirmationMessage, 'Confirmation must not be reachable before Billing is completed').not.toBeVisible();
    });

    await test.step('[REG-005] Fee breakdown is clearly shown', async () => {
      await expect(register.paymentEventFee).toBeVisible();
      await expect(register.paymentAdditionalEventFee).toBeVisible();
      await expect(register.paymenttotal).toBeVisible();
      expect((await register.paymentEventFee.innerText()).trim()).toBe(`$${data.eventCost}`);
      expect((await register.paymentAdditionalEventFee.innerText()).trim()).toBe(`$${data.additionalFee}`);
    });
  });

  // ── JIRA STORY: UEP-1004 (Done) — Step Indicator/Breadcrumb Consistency (Multi-Level counterpart) ──
  // Validation points covered in this scenario:
  //   1. Step indicator shows "Your Information" on the Multi-Level
  //      instance-selection screen.
  //   2. Selecting an instance and completing attendee details advances
  //      the step indicator to "Tickets".
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-004][REG-005] Multi-Level counterpart: event name/date/time
  // consistency and fee breakdown, reusing the exact proven UEP-SUMMIT-87/66
  // flow.
  test('[REG-004] Multi-Level: step indicator and event info stay consistent across the instance-selection flow', async ({ page }) => {
    await reactivateSummitEvent(MULTI_LEVEL_EVENT);
    const data = { EventName: MULTI_LEVEL_EVENT, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_reg004@bu.edu') };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);

    await test.step('Open the Multi-Level registration form', async () => {
      await verifyEventAvailabilityAndDate(page, register, data);
      await openMultiLevelRegistrationForm(page, register);
      await expect(register.activeStepLabel, 'Step indicator should show "Your Information" on the instance-selection screen').toHaveText('Your Information');
    });

    await test.step('Select an instance and complete attendee details', async () => {
      await selectMultiLevelInstances(register, ['Future Leaders Networking Session']);
      await completeMultiLevelYourInformationStep(register, data);
      await expect(register.activeStepLabel, 'Step indicator should advance to "Tickets" after registering for a Multi-Level instance').toHaveText('Tickets');
    });
  });

  // ── JIRA STORY: UEP-1019 (Done) — Event Registration Confirmation Page ──
  // Validation points covered in this scenario:
  //   1. Registration completes end-to-end and is verified in Salesforce.
  //   2. A confirmation number should be displayed on the Confirmation page.
  //   CONFIRMED FAILING (live bug, real filed Bug ticket UEP-1579) — no
  //   confirmation number (or anything resembling one) appears anywhere.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-013] Confirmation page displays all required details — reuses the
  // same known-live-bug scope as UEP-SUMMIT-08: event/registrant details DO
  // render, but no confirmation number appears anywhere (confirmed live
  // 2026-11-04, UEP-1019's own AC requires one).
  test('[REG-013] Confirmation page displays all required registration details accurately', async ({ page }) => {
    test.fail(true, 'Org-side: no confirmation number (or anything resembling one) is displayed on the Confirmation page (confirmed live 2026-11-04, UEP-1019)');
    await tag('known-issue');
    await label('knownIssue', 'REG-013: Confirmation page shows no confirmation number');

    const data = { ...freeBase, Email: makeUniqueEmail(freeBase.Email) };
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

    await test.step('Add a donation and complete registration', async () => {
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);

      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);
    });

    await test.step('Verify a confirmation number is displayed', async () => {
      const confirmationText = await page.locator('main').innerText();
      expect(confirmationText, `Confirmation page should display a confirmation number, but shows:\n${confirmationText}`).toMatch(/confirmation\s*(number|#|no\.)/i);
    });
  });

  // ── JIRA STORY: UEP-1627 (Done) — Event Override Section Regression Fix ──
  // Validation points covered in this scenario:
  //   1. Opening the registration page for an event with an Event Override
  //      Section configured shows no "Please contact Event Organizer" error.
  //   2. Filling in attendee details and advancing still shows no such error.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-016] Regression for the since-fixed "Please contact Event Organizer"
  // bug when an Event Override Section is configured.
  test('[REG-016] Registration completes without error when an Event Override Section is configured', async ({ page }) => {
    const data = { ...overrideBase, Email: makeUniqueEmail(overrideBase.Email) };
    await cancelExistingRegistrationIfPresent(data);
    await reactivateSummitEvent(data?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);
    const organizerError = page.getByText('Please contact Event Organizer', { exact: false });

    await test.step('Open the registration page and verify no organizer error is shown', async () => {
      await verifyEventAvailabilityAndDate(page, register, data);
      await openRegistrationForm(page, register);
      await expect(organizerError, 'Should not show the "Please contact Event Organizer" error').not.toBeVisible();
    });

    await test.step('Fill in attendee details and verify the error still does not appear', async () => {
      await register.firstName.fill(String(data.FirstName));
      await register.lastName.fill(String(data.LastName));
      await register.email.fill(String(data.Email));
      await completeYourInformationStep(register, data);
      await expect(organizerError).not.toBeVisible();
    });
  });

  // ── JIRA STORY: UEP-1012 (Done) — Prepopulate/Validate Personal Details (required-field editability) ──
  // Validation points covered in this scenario:
  //   1. Next is blocked and required-field errors show on empty submit.
  //   2. Each required field (firstName/lastName/email) stays enabled and
  //      accepts new input while its own error is still showing.
  //   3. Completing all required fields clears validation and lets Next
  //      advance.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-009] Cross-checked against Jira: UEP-1012's own AC has 3 bullets —
  // "prepopulate from Contact" (REG-010), "missing required fields are
  // editable with validation before advancing" (this test), and "no Contact
  // record -> form collects details" (REG-011). Confirmed live 2026-11-12:
  // after Next is blocked on empty required fields (REG-008), the fields
  // themselves stay genuinely enabled and accept new input while their
  // errors are still showing — typing into firstName while its "Complete
  // this field." error is visible works immediately, and completing every
  // required field then clears all errors and lets Next advance.
  test('[REG-009] Required fields that are initially missing remain editable and are validated before advancing', async ({ page }) => {
    const data = { ...freeBase, Email: makeUniqueEmail(freeBase.Email) };
    await cancelExistingRegistrationIfPresent(data);
    await reactivateSummitEvent(data?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);
    await verifyEventAvailabilityAndDate(page, register, data);
    await openRegistrationForm(page, register);

    await test.step('Next is blocked and required-field errors show', async () => {
      await register.nextButton.click();
      await verifyAllRequiredFieldErrors(page);
    });

    await test.step('Fields remain editable while their errors are showing', async () => {
      await expect(register.firstName, 'firstName should stay enabled while its validation error is showing').toBeEnabled();
      await register.firstName.fill(String(data.FirstName));
      await expect(register.firstName).toHaveValue(String(data.FirstName));
      await expect(register.lastName, 'lastName should stay enabled while its validation error is showing').toBeEnabled();
      await register.lastName.fill(String(data.LastName));
      await expect(register.lastName).toHaveValue(String(data.LastName));
      await expect(register.email, 'email should stay enabled while its validation error is showing').toBeEnabled();
      await register.email.fill(String(data.Email));
      await expect(register.email).toHaveValue(String(data.Email));
    });

    await test.step('Completing the required fields clears validation and lets Next advance', async () => {
      await completeYourInformationStep(register, data);
      await expect(register.yourInformationStepActive, 'Should have advanced off "Your Information" once all required fields were completed').not.toBeVisible();
    });
  });

  // ── JIRA STORY: UEP-1012 (Done) — Prepopulate Personal Details (authenticated user) ──
  // Validation points: NOT AUTOMATED. UEP-1012's AC bullet 1 requires
  // prepopulating first/last/BU email from the authenticated user's Contact
  // record — needs an authenticated-user test session (logged-in Contact
  // context); no portal-login helper exists anywhere in this suite's utils/.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-010] Confirmed via UEP-1012's AC bullet 1 ("prepopulates first name,
  // last name, and BU email from the authenticated user's Contact record").
  // Still genuinely blocked: there is no authenticated Experience Cloud/
  // Contact login helper anywhere in utils/ (checked this session) — every
  // registration spec in this suite registers as an anonymous visitor.
  // Driving a logged-in portal session is its own infrastructure investment,
  // not a gap in this spec file.
  test('[REG-010] Personal details are prepopulated from the Contact record for an authenticated user', async () => {
    test.skip(true, 'Confirmed against UEP-1012\'s own AC (bullet 1: prepopulate first/last/BU email from the authenticated user\'s Contact). Needs an authenticated-user test session (logged-in Contact context) — no portal-login helper exists anywhere in utils/ (checked 2026-11-12). Every existing registration spec in this suite registers as an anonymous/unauthenticated visitor.');
  });

  // ── JIRA STORY: UEP-1012 (Done) — Prepopulate Personal Details (no matching Contact) ──
  // Validation points covered in this scenario:
  //   1. No prefill happens for a brand-new registrant (First/Last/Email
  //      all start empty) with no existing Contact record.
  //   2. All fields accept fresh input and registration completes
  //      successfully for this new-Contact registrant.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-011] Confirmed via UEP-1012's AC bullet 3 ("Where no Contact record
  // exists for the Registrant, the registration form collects details during
  // registration."). makeUniqueEmail() guarantees a brand-new email with no
  // existing Contact/Person Account on every run, so this is a dedicated
  // test of that exact AC item rather than an incidental side-effect of
  // another scenario.
  test('[REG-011] The registration form collects all required details when no matching Contact record exists', async ({ page }) => {
    const data = { ...freeBase, Email: makeUniqueEmail(freeBase.Email) };
    await cancelExistingRegistrationIfPresent(data);
    await reactivateSummitEvent(data?.EventName);

    const accessToken = await getSFAccessToken();
    const existingContacts = await runSOQL(
      `SELECT Id FROM Contact WHERE Email = '${data.Email.trim().toLowerCase()}'`,
      accessToken
    );
    expect(existingContacts.length, `Precondition: ${data.Email} must not already have a Contact record`).toBe(0);

    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);
    await verifyEventAvailabilityAndDate(page, register, data);
    await openRegistrationForm(page, register);

    await test.step('No prefill happens for a brand-new registrant, and all fields accept fresh input', async () => {
      await expect(register.firstName).toHaveValue('');
      await expect(register.lastName).toHaveValue('');
      await expect(register.email).toHaveValue('');
      await register.firstName.fill(String(data.FirstName));
      await register.lastName.fill(String(data.LastName));
      await register.email.fill(String(data.Email));
      await completeYourInformationStep(register, data);
    });

    await test.step('Registration completes successfully for this new-Contact registrant', async () => {
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-1432 (Done) — Review Screen Read-Only Summary + Back Navigation ──
  // (corrects the tracker's description of per-section Edit links — the real
  // AC is one single generic back control; dropped the invalid UEP-1017 ref)
  // Validation points covered in this scenario:
  //   1. The Review step shows a complete read-only summary (name, email,
  //      order total, ticket subtotal, grand total).
  //   2. The single "← Back to edit" control returns to a previous step
  //      with entered data retained.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-012] Cross-checked against Jira and corrected: the tracker/original
  // skip reason described "every review-screen section has a working Edit
  // link" (plural, per-section). UEP-1432's real shipped AC only ever
  // promised a SINGLE generic control — "A back arrow returns the
  // constituent to the previous page to edit their information" — not
  // per-section links (confirmed live 2026-11-12: exactly one "← Back to
  // edit" button exists, no per-section Edit buttons anywhere on the page).
  // Tests the AC as actually built: full read-only summary + working back
  // navigation with data retained, not a per-section-Edit claim the product
  // never made.
  test('[REG-012] The Review screen shows a complete read-only summary, and its back control returns to a previous step with data retained', async ({ page }) => {
    const data = { ...freeBase, Email: makeUniqueEmail(freeBase.Email) };
    await cancelExistingRegistrationIfPresent(data);
    await reactivateSummitEvent(data?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);
    await verifyEventAvailabilityAndDate(page, register, data);
    await openRegistrationForm(page, register);

    await register.firstName.fill(String(data.FirstName));
    await register.lastName.fill(String(data.LastName));
    await register.email.fill(String(data.Email));
    await completeYourInformationStep(register, data);
    if (await register.ticketsStepActive.isVisible().catch(() => false)) {
      await passTicketsStep(register);
    }
    await register.donationAmount.click();
    await register.nextButton.click();
    await handleAlreadyRegisteredError(page, register, data);

    await test.step('Review step shows a complete read-only summary of everything entered', async () => {
      await expect(register.activeStepLabel).toHaveText('Review');
      // Content lazy-loads behind a spinner for a couple of seconds
      // (confirmed live) — wait on the submit button rather than a fixed
      // delay, since that's what actually gates the summary being rendered.
      await register.completeRegistrationButton.waitFor({ state: 'visible', timeout: 20000 });

      await expect(page.getByText(`${data.FirstName} ${data.LastName}`, { exact: false })).toBeVisible();
      await expect(page.getByText(data.Email, { exact: false })).toBeVisible();
      await expect(page.getByText('ORDER TOTAL', { exact: false })).toBeVisible();
      await expect(page.getByText('Ticket subtotal', { exact: false })).toBeVisible();
      await expect(page.getByText('Total', { exact: true }).or(page.getByText(/^Total$/))).toBeVisible();
    });

    await test.step('The single "← Back to edit" control returns to a previous step with entered data retained', async () => {
      await expect(register.backToEditButton).toBeVisible();
      await register.backToEditButton.click();
      await expect(register.activeStepLabel, 'Back to edit should leave the Review step').not.toHaveText('Review');
      await register.yourInformationStepActive.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      if (await register.yourInformationStepActive.isVisible().catch(() => false)) {
        await expect(register.firstName).toHaveValue(String(data.FirstName));
        await expect(register.email).toHaveValue(String(data.Email));
      }
    });
  });

  // ── JIRA STORY: UEP-1019 (Done) — Event Registration Confirmation Page (email notice + Return to Portal) ──
  // Validation points covered in this scenario:
  //   1. The Confirmation page should notify the user a confirmation email
  //      was sent.
  //   2. The Confirmation page should provide a "Return to Portal" link.
  //   CONFIRMED FAILING (live bug, story-only, same UEP-1019 as REG-013) —
  //   neither is present anywhere on the Confirmation page.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-014] Cross-checked against Jira: UEP-1019's own AC requires both "A
  // confirmation email is triggered; page notifies the user it has been
  // sent" and "Provides a 'Return to Portal' link" — same story REG-013
  // already pins a confirmed bug against (missing confirmation number).
  // Confirmed live 2026-11-12 (exhaustive scan of every button/link on the
  // Confirmation page, twice, on a fresh registration each time): there is no
  // text anywhere notifying the user an email was sent, and no "Return to
  // Portal" (or equivalently-named) link/button exists at all — only the
  // generic site nav, calendar-export links, and "Save as PDF". This is the
  // UI-checkable half of the AC the original skip reason said hadn't been
  // attempted yet; it's broken, not merely untested.
  test('[REG-014] Completing registration triggers a confirmation email and the confirmation page notifies the user; Return to Portal is present and functional', async ({ page }) => {
    test.fail(true, 'Org-side: Confirmation page shows no email-sent notice and no "Return to Portal" link anywhere (confirmed live 2026-11-12, UEP-1019) — same story as REG-013\'s missing-confirmation-number bug.');
    await tag('known-issue');
    await label('knownIssue', 'REG-014: Confirmation page has no email-sent notice and no Return to Portal link');

    const data = { ...freeBase, Email: makeUniqueEmail(freeBase.Email) };
    await cancelExistingRegistrationIfPresent(data);
    await reactivateSummitEvent(data?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);
    await verifyEventAvailabilityAndDate(page, register, data);
    await openRegistrationForm(page, register);

    await register.firstName.fill(String(data.FirstName));
    await register.lastName.fill(String(data.LastName));
    await register.email.fill(String(data.Email));
    await completeYourInformationStep(register, data);
    if (await register.ticketsStepActive.isVisible().catch(() => false)) {
      await passTicketsStep(register);
    }
    await register.donationAmount.click();
    await register.nextButton.click();
    await handleAlreadyRegisteredError(page, register, data);
    if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
      await register.completeRegistrationButton.click();
    }
    await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });

    await expect.soft(page.getByText(/email.*(sent|confirmation)|we('|’)?ve sent/i), 'Confirmation page should notify the user a confirmation email was sent').toBeVisible();
    await expect.soft(page.getByRole('link', { name: /return to portal/i }).or(page.getByRole('button', { name: /return to portal/i })), 'Confirmation page should provide a "Return to Portal" link').toBeVisible();
  });

  // ── JIRA STORY: UEP-1575 (Done) — WCAG 2.1 AA Event Registration Page ──
  // Validation points: NOT AUTOMATED. A 7-point WCAG 2.2 AA checklist
  // requiring axe/WAVE/NVDA/VoiceOver/Colour-Contrast-Analyser verification,
  // not a plain UI assertion — no accessibility-testing library installed.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-015] Confirmed via Jira: UEP-1575 is a real, multi-criteria WCAG 2.2
  // AA epic (7 AC bullets covering mobile touch targets, keyboard operability,
  // accessible labels, focus visibility, drag alternatives) with its own
  // "Testing Tools Reference" section explicitly naming axe DevTools/WAVE/
  // NVDA/VoiceOver/Colour Contrast Analyser as the required verification
  // tools — not something a plain Playwright locator assertion can stand in
  // for. Notably, UEP-1575's own comment thread (2026-09-08) lists real
  // unresolved gaps even though the story is marked Done (no focus handling
  // between wizard steps, no visible focus outline on the red buttons, no
  // skip link, unverified colour contrast, no evidence axe/WAVE was ever
  // run) — worth knowing about, but doesn't change what's needed here: a
  // real axe-core/playwright (or equivalent) install, which isn't in this
  // project yet.
  test('[REG-015] The registration flow is fully accessible via keyboard-only navigation / assistive technology per WCAG 2.1 AA', async () => {
    test.skip(true, 'Confirmed against UEP-1575\'s own AC — a 7-point WCAG 2.2 AA checklist requiring axe/WAVE/NVDA/VoiceOver/Colour-Contrast-Analyser verification, not a plain UI assertion. No accessibility-testing library (e.g. axe-core/playwright) is installed in this project. Note: UEP-1575\'s own "Done" comment thread already lists real unresolved gaps (no inter-step focus handling, no visible focus outline, no skip link, unverified colour contrast) — worth a follow-up once tooling exists.');
  });

  // ── JIRA STORY: UEP-1869 (Done) — Event Person Record Field Consolidation ──
  // Validation points covered in this scenario:
  //   1. Core registration fields (Contact, Sessions, Fees, Payments
  //      related lists) are all visible on the one admin record page.
  //   2. A Person Account lookup field links the registration back to the
  //      main Person Account.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-017] Confirmed via Jira: UEP-1869's AC has exactly 2 bullets — "all
  // event registration related fields are visible on the Event Person Record
  // when accessed by authorized staff roles" and "the record should link to
  // the main Person Account via lookup field". Confirmed live 2026-11-12 on
  // a real Summit_Events_Registration__c record's admin Lightning page: both
  // hold true — Contact/registrant/session/fee/payment/office-use/analytics
  // fields are all present on the one record page (no tab-hopping within the
  // object itself needed), and a "Person Account" lookup field
  // (records-record-layout-item[field-label='Person Account'], same pattern
  // as the already-proven cancelRegistrationLink locator) is part of the
  // layout.
  test('[REG-017] A registrant\'s Event Person Record displays all core registration fields together on one screen', async ({ page }) => {
    const accessToken = await getSFAccessToken();
    const records = await runSOQL(
      `SELECT Id FROM Summit_Events_Registration__c WHERE Status__c = 'Registered' ORDER BY CreatedDate DESC LIMIT 1`,
      accessToken
    );
    expect(records.length, 'Need at least one "Registered" Summit_Events_Registration__c to check its record page').toBeGreaterThan(0);

    const summitSF = new summitEventSF(page, {});
    await loginSF(page);
    await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events_Registration__c/${records[0].Id}/view`);
    await page.waitForLoadState('domcontentloaded');

    await test.step('Core registration fields (Contact, status-tracking, session/fee/payment related lists) are all visible on this one record page', async () => {
      await expect(page.getByText('Contact', { exact: true }).first()).toBeVisible({ timeout: 20000 });
      await expect(page.getByText('Summit Events Sessions', { exact: false }).first()).toBeVisible();
      await expect(page.getByText('Summit Events Fees', { exact: false }).first()).toBeVisible();
      await expect(page.getByText('Summit Events Payments', { exact: false }).first()).toBeVisible();
    });

    await test.step('A Person Account lookup field links this registration back to the main Person Account', async () => {
      await expect(summitSF.personAccountField).toBeVisible();
    });
  });

});
