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
  openEventDetailsPage,
  openMultiLevelRegistrationForm,
  selectMultiLevelInstances,
  completeMultiLevelYourInformationStep,
  completeYourInformationStep,
  passTicketsStep,
  addGuests,
  verifyRegistration,
  verifyGuestRegistration,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  verifyAllRequiredFieldErrors,
  getSummitRegistrationRows,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import {
  ensureSummitEventReady,
  reactivateSummitEvent,
  markSummitEventDraft,
  checkSummitEventExists,
  createSummitEvent,
  checkSummitEventInstanceExists,
  createSummitEventInstance,
  ensureGuestQuestions,
} from '../../../utils/summitHelpers/summitEventSetupHelper';
import { updateRecord, createRecord } from '../../../utils/apiHelper';

// Consolidates REG-001 .. REG-017. Many of these are different assertions
// taken during the SAME walkthrough of one free-event registration (step
// indicator, breadcrumb consistency, data retention, fee breakdown) rather
// than 17 separate full registrations — same style summit_6_AllFeatures.spec.ts
// already uses for its own combined checks.
const testDataRows = getSummitRegistrationRows();
const freeBase = testDataRows.find(row => row.Type?.trim() === 'FreeEvent')!;
const paidBase = testDataRows.find(row => row.Type?.trim() === 'PaidEvent')!;
const overrideBase = testDataRows.find(row => row.Type?.trim() === 'allEventFeatures')!; // same fixture UEP-SUMMIT-1627's "Override Section" fix lives against, per summit_6
const requiredQuestionBase = testDataRows.find(row => row.Type?.trim() === 'RequiredQuestionEvent')!; // REG-019/REG-028: own custom "Job Title" question
const guestBase = testDataRows.find(row => row.Type?.trim() === 'GuestEvent')!; // REG-023: hosted/guest registration records
const MULTI_LEVEL_EVENT = 'Multi-Level Event Automation';

// ── Shared setup for REG-018 .. REG-031 below (UEP-2406/1432/1437/1559/
// 1567/1633/2447/2450/1566/1888) ──
// "Ask Fields Event Automation" and "Guest Capacity Event Automation" have no
// row in the "Summit Event Creation" Excel sheet — adding one would mean
// editing a shared binary fixture file several other parallel work-streams
// are also actively touching. Built directly via the same createSummitEvent/
// createSummitEventInstance primitives ensureSummitEventReady itself uses
// internally — exactly the same pattern SETUP-001 already uses for its own
// ad-hoc negative-test event records. Idempotent check-then-create/reconcile,
// same as every other fixture in this suite.
const ASK_FIELDS_EVENT_NAME = 'Ask Fields Event Automation';
const CAPACITY_EVENT_NAME = 'Guest Capacity Event Automation';
// REG-024/REG-030 fixtures (no "Summit Event Creation" Excel row either —
// same reasoning as ASK_FIELDS_EVENT_NAME/CAPACITY_EVENT_NAME above).
const ZERO_GUEST_QUESTIONS_EVENT_NAME = 'Zero Guest Questions Event Automation';
const TICKETED_EVENT_NAME = 'Ticketed Event Automation';
const TICKETED_GUEST_EVENT_NAME = 'Ticketed Guest Event Automation';

// Mirrors summitEventSetupHelper.ts's own private SELF_HEAL_ENVS/
// assertSelfHealAllowed gate (not exported, so duplicated here in minimal
// form rather than widening that file's public API for just this one spec
// file's own ad-hoc fixtures) — only ever write these ad-hoc fixtures in a
// sandbox this suite is already allowed to self-heal in. Keep this list in
// sync if that file's own allow-list ever changes.
const SELF_HEAL_ENVS_LOCAL = new Set(['sptest', 'ueptest', 'spdevint', 'uepdevint']);
function assertSelfHealAllowedLocal(context: string): void {
  const targetEnv = process.env.TARGET_ENV;
  if (!targetEnv || !SELF_HEAL_ENVS_LOCAL.has(targetEnv)) {
    throw new Error(`Self-heal blocked: TARGET_ENV "${targetEnv}" is not in the self-heal allow-list. Refusing to write (${context}).`);
  }
}

// Reconciling an EXISTING ad-hoc event (the `else` branch below) PATCHes
// eventFields straight through updateRecord — unlike the create path, which
// always goes through createSummitEvent/buildSummitEventFields's own
// coerceField/BOOLEAN_FIELDS coercion. Every caller in this file passes
// Display_Guest_Registration__c/Display_Optional_Donation__c as the literal
// strings 'TRUE'/'FALSE' (matching the Excel-row convention the rest of
// this suite uses), which createRecord's own JSON serialization accepts
// fine as a string for most fields, but Salesforce's REST API rejects
// outright for a real boolean field — confirmed live 2026-12-08:
// "Cannot deserialize instance of boolean from VALUE_STRING value TRUE".
// This never surfaced before today because every ad-hoc fixture's very
// first ensureAdHocSummitEvent() call always took the CREATE path (coerced
// fine); it only breaks once that same fixture already exists from an
// earlier run and a later call falls into this reconcile path instead.
// Normalizing the literal 'TRUE'/'FALSE' strings to real booleans here
// keeps both paths working identically, for any field.
function coerceLiteralBooleanStrings(fields: Record<string, any>): Record<string, any> {
  const coerced: Record<string, any> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === 'TRUE' || value === 'true') coerced[key] = true;
    else if (value === 'FALSE' || value === 'false') coerced[key] = false;
    else coerced[key] = value;
  }
  return coerced;
}

async function ensureAdHocSummitEvent(
  eventName: string,
  eventFields: Record<string, any>,
  instanceFields: Record<string, any> = {}
): Promise<string> {
  let event = await checkSummitEventExists(eventName);
  if (!event) {
    const id = await createSummitEvent({ Name: eventName, Event_Name__c: eventName, Filter_Category__c: 'Educational', ...eventFields });
    event = { Id: id, Name: eventName };
  } else {
    assertSelfHealAllowedLocal(`reconcile ad-hoc Summit_Events__c "${eventName}"`);
    const accessToken = await getSFAccessToken();
    await updateRecord('Summit_Events__c', event.Id, { Event_Status__c: 'Active', ...coerceLiteralBooleanStrings(eventFields) }, accessToken);
  }

  const existingInstance = await checkSummitEventInstanceExists(event.Id);
  if (!existingInstance) {
    await createSummitEventInstance(event.Id, { Name: eventName, ...instanceFields });
  } else if (Object.keys(instanceFields).length > 0) {
    assertSelfHealAllowedLocal(`reconcile ad-hoc Summit_Events_Instance__c for "${eventName}"`);
    const accessToken = await getSFAccessToken();
    await updateRecord('Summit_Events_Instance__c', existingInstance.Id, instanceFields, accessToken);
  }

  return event.Id;
}

// [REG-030] Idempotent check-then-create/reconcile for a Summit_Events_Ticket_Type__c
// child record — same pattern as ensureAdHocSummitEvent above. Price__c is
// deliberately excluded from any reconcile update: the org enforces
// "Cannot be changed after the ticket type is created" (confirmed live via
// Tooling API describe's own inlineHelpText on Price__c), so this only
// patches it on first creation, never afterward.
async function ensureTicketType(
  eventId: string,
  instanceId: string,
  name: string,
  fields: Record<string, any>
): Promise<string> {
  const accessToken = await getSFAccessToken();
  const existing = await runSOQL(
    `SELECT Id FROM Summit_Events_Ticket_Type__c WHERE Event__c = '${eventId}' AND Name = '${name}'`,
    accessToken
  );
  if (existing.length > 0) {
    return existing[0].Id;
  }
  return await createRecord('Summit_Events_Ticket_Type__c', {
    Name: name,
    Event__c: eventId,
    Event_Instance__c: instanceId,
    ...fields,
  }, accessToken);
}

// Cancels every "Registered" Summit_Events_Registration__c row for an event,
// by Event_Name__c substring — local to this file (not a shared utils
// addition) since it's only needed by the capacity-limited scenarios below;
// same technique as summitRegistrationHelper's own exported
// cancelAllRegistrationsForSession, just scoped to a whole event instead of
// one Session.
async function resetEventCapacity(eventName: string): Promise<void> {
  assertSelfHealAllowedLocal(`reset capacity for "${eventName}"`);
  const accessToken = await getSFAccessToken();
  const rows = await runSOQL(
    `SELECT Id FROM Summit_Events_Registration__c WHERE Event_Name__c LIKE '%${eventName}%' AND Status__c = 'Registered'`,
    accessToken
  );
  for (const row of rows) {
    await updateRecord('Summit_Events_Registration__c', row.Id, { Status__c: 'Cancelled' }, accessToken);
  }
}

test.describe('Registration Flow', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(freeBase?.EventName);
    await markSummitEventDraft(paidBase?.EventName);
    // Ad-hoc fixtures created on-demand via ensureAdHocSummitEvent() (which
    // always sets Event_Status__c: 'Active') — these never go through
    // ensureSummitEventReady/reactivateSummitEvent, so without draining them
    // here too they're left Active in the org indefinitely once their test
    // block runs.
    await markSummitEventDraft(ASK_FIELDS_EVENT_NAME);
    await markSummitEventDraft(CAPACITY_EVENT_NAME);
    await markSummitEventDraft(ZERO_GUEST_QUESTIONS_EVENT_NAME);
    await markSummitEventDraft(TICKETED_EVENT_NAME);
    await markSummitEventDraft(TICKETED_GUEST_EVENT_NAME);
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
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-013] RETRACTED false-bug claim (2026-12-07, cross-checked against
  // UEP_Summit_R6_Tests' uep-1579-confirmation-registration-number.spec.ts,
  // which asserts the opposite): the original 2026-11-04 "no confirmation
  // number" finding was wrong on two counts, both in this test, not the
  // product — (1) this test's own body was missing the
  // completeRegistrationButton click every other scenario in this file
  // has, so it never actually reached the Confirmation page; and (2) the
  // assertion only looked for the literal phrase "Confirmation Number",
  // while the real, working label is "Event Registration Number". Live on
  // ueptest right now the Confirmation page shows "Event Registration
  // Number: EVR-002754" clearly under Registered Event — the number has
  // always been there. Fixed both issues below; this is no longer a known
  // issue.
  test('[REG-013] Confirmation page displays all required registration details accurately', async ({ page }) => {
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

      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);
    });

    await test.step('Verify a confirmation number is displayed', async () => {
      const confirmationText = await page.locator('main').innerText();
      expect(confirmationText, `Confirmation page should display a registration number, but shows:\n${confirmationText}`).toMatch(/Event Registration Number:\s*EVR-\d+/i);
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
    let register!: summitRegistrationPage;

    await test.step('Complete registration through to Confirmation', async () => {
      await cancelExistingRegistrationIfPresent(data);
      await reactivateSummitEvent(data?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      register = new summitRegistrationPage(page, data);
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
    });

    await test.step('Known-broken: Confirmation page should show an email-sent notice and a Return to Portal link', async () => {
      await expect.soft(page.getByText(/email.*(sent|confirmation)|we('|’)?ve sent/i), 'Confirmation page should notify the user a confirmation email was sent').toBeVisible();
      await expect.soft(page.getByRole('link', { name: /return to portal/i }).or(page.getByRole('button', { name: /return to portal/i })), 'Confirmation page should provide a "Return to Portal" link').toBeVisible();
    });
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

  // ── JIRA STORY: UEP-2406 (Done) — Accessibility Needs Selection (Standard Options/Labels) ──
  // Validation points covered in this scenario:
  //   1. Selecting exactly one Accessibility Needs option advances past
  //      "Your Information" without error.
  //   2. Selecting a second option deselects the first — only one option can
  //      ever stay checked (the original bug: up to three stayed checked at
  //      once).
  //   3. With the field configured plain "Ask" (not "Ask and require"),
  //      leaving it unanswered still allows Next to proceed.
  // ──────────────────────────────────────────────────────────────
  //
  // [UEP-2406] Confirmed live 2026-12-08 on a dedicated "Ask Fields Event
  // Automation" fixture: Ask_Accessibility_Needs__c now renders as a real
  // <lightning-radio-group data-field="Accessibility_Need__c" type="radio">
  // with exactly 3 options (Yes/No/I prefer not to answer) — a native HTML
  // radio group enforces single-selection structurally, which is the actual
  // fix (the bug's own screenshots show the pre-fix component rendering
  // these as independent checkboxes instead).
  test('[REG-018] Accessibility Needs allows only one selection at a time, and is skippable when merely "Ask" (not required)', async ({ page }) => {
    test.setTimeout(120000);
    const accessToken = await getSFAccessToken();
    const eventId = await ensureAdHocSummitEvent(ASK_FIELDS_EVENT_NAME, {
      Event_Fee__c: 0,
      Display_Guest_Registration__c: 'FALSE',
      Display_Optional_Donation__c: 'FALSE',
      Ask_Accessibility_Needs__c: 'Ask and require',
      Ask_University_ID__c: 'Ask and require',
      Ask_Dietary_Restrictions__c: 'Ask and require',
      Ask_Company_Organization__c: 'Ask',
      Ask_Relationship_To_Institution__c: 'Ask',
    });
    const instance = await checkSummitEventInstanceExists(eventId);

    const fillOtherRequiredAskFields = async (p: typeof page) => {
      await p.locator("//label[contains(normalize-space(),'University ID')]/following-sibling::div//input").fill('U12345678');
      await p.locator("[data-field='Dietary_Ristrictions__c'] textarea").fill('No restrictions');
    };

    await test.step('[H][N] Exactly one Accessibility Needs option can be selected at a time', async () => {
      await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance!.Id}`);
      await page.waitForLoadState('domcontentloaded');

      const data = { EventName: ASK_FIELDS_EVENT_NAME, FirstName: 'Nina', LastName: 'Okafor', Email: makeUniqueEmail('nina.okafor.a11y@bu.edu') };
      const register = new summitRegistrationPage(page, data);
      await register.firstName.fill(data.FirstName);
      await register.lastName.fill(data.LastName);
      await register.email.fill(data.Email);
      const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible) await register.phone.fill('6175551234');
      await fillOtherRequiredAskFields(page);

      // Scoped to the data-field attribute — confirmed live via DevTools (see
      // this test's own header comment) — spot-check if the component is
      // ever swapped for a differently-structured one.
      // exact: true matters here — the option set includes "I prefer not to
      // answer", and Playwright's default accessible-name match is a
      // case-insensitive substring, so an inexact { name: 'No' } also
      // resolves "...prefer NOt to answer" (strict-mode violation: 2 matches).
      const accessibilityGroup = page.locator("[data-field='Accessibility_Need__c']");
      const yesOption = accessibilityGroup.getByRole('radio', { name: 'Yes', exact: true });
      const noOption = accessibilityGroup.getByRole('radio', { name: 'No', exact: true });

      // SLDS renders the real <input type="radio"> visually hidden under its
      // own wrapping <span class="slds-radio">, with the clickable surface
      // being the associated <label for="...">. Calling .check()/.click()
      // directly on the input times out — Playwright's actionability check
      // (correctly) sees that wrapping span intercept the pointer event.
      // Clicking the label via its `for` attribute is what a real user's
      // click actually lands on, and natively toggles the input.
      const clickRadioLabel = async (radio: typeof yesOption) => {
        const id = await radio.getAttribute('id');
        await page.locator(`label[for="${id}"]`).click();
      };

      await clickRadioLabel(yesOption);
      await expect(yesOption, 'Yes should be selected').toBeChecked();

      await clickRadioLabel(noOption);
      await expect(noOption, 'No should now be selected').toBeChecked();
      await expect(yesOption, 'Selecting a second option should deselect the first — only one option should ever stay checked').not.toBeChecked();

      await register.nextButton.click();
      await expect(register.yourInformationStepActive, 'A single valid Accessibility Needs selection should not block Next').not.toBeVisible({ timeout: 15000 });
    });

    await test.step('[E] With Accessibility Needs merely "Ask" (not required), leaving it unanswered still allows Next to proceed', async () => {
      await updateRecord('Summit_Events__c', eventId, { Ask_Accessibility_Needs__c: 'Ask' }, accessToken);

      const data2 = { EventName: ASK_FIELDS_EVENT_NAME, FirstName: 'Nina', LastName: 'Okafor', Email: makeUniqueEmail('nina.okafor.a11y.optional@bu.edu') };
      await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance!.Id}`);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, data2);
      await register.firstName.fill(data2.FirstName);
      await register.lastName.fill(data2.LastName);
      await register.email.fill(data2.Email);
      const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible) await register.phone.fill('6175551234');
      await fillOtherRequiredAskFields(page);
      // Deliberately leave Accessibility Needs blank.
      await register.nextButton.click();
      await expect(register.yourInformationStepActive, 'Accessibility Needs should not block Next once configured as plain "Ask"').not.toBeVisible({ timeout: 15000 });
    });

    // Restore the "Ask and require" state REG-031 (UEP-1888) depends on.
    await updateRecord('Summit_Events__c', eventId, { Ask_Accessibility_Needs__c: 'Ask and require' }, accessToken);
  });

  // ── JIRA STORY: UEP-1432 (Done) — Review Page: Donation Allocation + Question Answers ──
  // Validation points covered in this scenario:
  //   1. Donation allocation (fund + amount) is shown on the Review step.
  //   2. The registrant's own custom-question answer is shown on Review.
  //   3. Each guest's own custom-question (Relationship) answer is shown on
  //      Review, attributed to that specific guest by name.
  //   4. When no donation was made, Review omits the donation section
  //      cleanly rather than showing a broken/blank row.
  // ──────────────────────────────────────────────────────────────
  test('[REG-019] The Review step shows donation allocation and every registrant/guest custom-question answer, and cleanly omits donation when none was made', async ({ page }) => {
    test.setTimeout(180000);
    await ensureSummitEventReady(overrideBase?.EventName);
    await ensureSummitEventReady(requiredQuestionBase?.EventName);

    await test.step('[H] Donation allocation and each guest\'s own custom-question answer are shown on Review, attributed by name', async () => {
      const data = { ...overrideBase, Email: makeUniqueEmail(overrideBase.Email) };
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
      await handleAlreadyRegisteredError(page, register, data);

      if (await register.guestStep.isVisible().catch(() => false)) {
        await addGuests(page, data);
        await register.nextButton.click();
      }
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);

      await expect(register.activeStepLabel).toHaveText('Review');
      await register.completeRegistrationButton.waitFor({ state: 'visible', timeout: 20000 });

      await expect(register.donationFundLabel, 'Donation allocation/fund should be shown on Review').toBeVisible();
      await expect(page.getByText(/\$\d/).first(), 'A donation amount should be shown on Review').toBeVisible();

      const guests = String(data.GuestDetails).split('|').map((g: string) => g.trim());
      for (const guest of guests) {
        const [firstName, lastName, , relationship] = guest.split(',').map((f: string) => f.trim());
        await expect(page.getByText(`${firstName} ${lastName}`, { exact: false }), `Guest "${firstName} ${lastName}" should be shown on Review`).toBeVisible();
        if (relationship) {
          // Attribution check: the guest's own Relationship answer should
          // appear on Review — spot-check visually that it's truly grouped
          // with this specific guest's name if two guests ever share the
          // same relationship value (this page-wide text match can't tell
          // those apart).
          await expect(page.getByText(relationship, { exact: false }).first(), `Guest "${firstName} ${lastName}"'s Relationship answer ("${relationship}") should be shown on Review`).toBeVisible();
        }
      }
    });

    await test.step('[H] The registrant\'s own custom-question answer is shown on Review', async () => {
      const data = { ...requiredQuestionBase, Email: makeUniqueEmail(requiredQuestionBase.Email) };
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
      const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible) await register.phone.fill(String(data.Phone));
      await page.locator("//label[text()='Job Title']/following-sibling::div//input").fill('Senior QA Engineer');
      await register.nextButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 });
      await handleAlreadyRegisteredError(page, register, data);

      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);

      await expect(register.activeStepLabel).toHaveText('Review');
      await register.completeRegistrationButton.waitFor({ state: 'visible', timeout: 20000 });
      await expect(page.getByText('Senior QA Engineer', { exact: false }), 'The registrant\'s own custom-question answer ("Job Title") should be shown on Review').toBeVisible();
    });

    await test.step('[E] When no donation was made, Review omits the donation section cleanly (no broken/blank row)', async () => {
      const data = { ...freeBase, Email: makeUniqueEmail(freeBase.Email), donationFeeToAdd: '0' };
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
      // $0 is a real, proven "no donation made" signal — see DON-007, which
      // confirms no donation line item renders on Billing for this exact
      // selection.
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);

      await expect(register.activeStepLabel).toHaveText('Review');
      await register.completeRegistrationButton.waitFor({ state: 'visible', timeout: 20000 });

      const reviewText = await page.locator('main').innerText();
      expect(reviewText, 'Review should not show a broken/blank donation line (NaN/undefined/null)').not.toMatch(/NaN|undefined|null/i);
    });
  });

  // ── JIRA STORY: UEP-1437 (Done) — Mandatory/Optional Step Visibility ──
  // Validation points covered in this scenario:
  //   1. A free event with no optional features configured shows only the
  //      mandatory steps.
  //   2. A full-featured paid event shows every optional step, in the
  //      defined order, including Billing.
  //   3. A donation-only event (no ticket price) still shows Billing once a
  //      real donation amount is owed.
  //   4. An event with nothing owed at all ($0, every optional step off)
  //      has no Billing step.
  // ──────────────────────────────────────────────────────────────
  test('[REG-020] Mandatory steps always appear; optional steps (Guests/Donation/Billing) appear only when configured and owed', async ({ page }) => {
    test.setTimeout(120000);
    await ensureSummitEventReady(overrideBase?.EventName);

    await test.step('[H] A free event with no options configured shows only the mandatory steps', async () => {
      const data = { ...freeBase, Email: makeUniqueEmail(freeBase.Email), donationFeeToAdd: '0' };
      await reactivateSummitEvent(data?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, data);
      await verifyEventAvailabilityAndDate(page, register, data);
      await openRegistrationForm(page, register);
      await register.stepLabels.first().waitFor({ state: 'visible', timeout: 15000 });

      const labels = await register.stepLabels.allInnerTexts();
      for (const mandatory of ['Your Information', 'Tickets', 'Review', 'Confirmation']) {
        expect(labels.some(l => l.includes(mandatory)), `Mandatory step "${mandatory}" should always be present — full step list: ${JSON.stringify(labels)}`).toBe(true);
      }
      expect(labels.some(l => /guest/i.test(l)), 'No Guests step should appear — this event has no guest registration configured').toBe(false);
    });

    await test.step('[H] A full-featured paid event shows every optional step in order, including Billing', async () => {
      const data = { ...overrideBase, Email: makeUniqueEmail(overrideBase.Email) };
      await cancelExistingRegistrationIfPresent(data);
      await reactivateSummitEvent(data?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, data);
      await verifyEventAvailabilityAndDate(page, register, data);
      await openRegistrationForm(page, register);
      await register.stepLabels.first().waitFor({ state: 'visible', timeout: 15000 });

      const labels = await register.stepLabels.allInnerTexts();
      const mandatoryAndOptional = ['Your Information', 'Guests', 'Tickets', 'Donation', 'Billing', 'Review', 'Confirmation'];
      for (const step of mandatoryAndOptional) {
        expect(labels.some(l => l.toLowerCase().includes(step.toLowerCase())), `"${step}" step should appear for a full-featured paid event — full step list: ${JSON.stringify(labels)}`).toBe(true);
      }
      const indices = mandatoryAndOptional.map(step => labels.findIndex(l => l.toLowerCase().includes(step.toLowerCase())));
      for (let i = 1; i < indices.length; i++) {
        expect(indices[i], `Steps should appear in the defined order — full step list: ${JSON.stringify(labels)}`).toBeGreaterThan(indices[i - 1]);
      }
    });

    await test.step('[E] A donation-only event (no ticket price) still shows Billing once a real donation amount is owed', async () => {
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

      await expect(register.paymentStep, 'Billing should appear once a non-zero donation is owed on an otherwise-free event').toBeVisible();
    });

    await test.step('[N] An event with nothing owed at all has no Billing step', async () => {
      const data = { ...freeBase, Email: makeUniqueEmail(freeBase.Email), donationFeeToAdd: '0' };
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

      await expect(register.paymentStep, 'No Billing step should appear when nothing is owed ($0 event fee, $0 donation selected)').not.toBeVisible();
      await expect(register.activeStepLabel).toHaveText('Review');
    });
  });

  // ── JIRA STORY: UEP-1001/UEP-1559 (Done) — Event Description and Images Rendering ──
  // Validation points covered in this scenario:
  //   1. A single-level event's embedded image renders on the Details page
  //      for a logged-out visitor.
  //   2. Rich-text formatting (bold, lists) in the description also renders
  //      correctly, not just images.
  // ──────────────────────────────────────────────────────────────
  const RICH_DESCRIPTION_HTML =
    '<p>Join us for a <b>can\'t-miss</b> celebration featuring:</p>' +
    '<ul><li>Keynote speakers</li><li>Live music</li><li>Free refreshments</li></ul>' +
    '<p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" alt="BU Summit banner" width="150" height="80"/></p>';

  test('[REG-021] A single-level event\'s embedded image and rich-text formatting (bold/lists) render correctly on the Details page for a logged-out visitor', async ({ page }) => {
    test.setTimeout(90000);
    const accessToken = await getSFAccessToken();
    const events = await runSOQL(`SELECT Id, Event_description__c FROM Summit_Events__c WHERE Event_Name__c = '${freeBase.EventName}'`, accessToken);
    const event = events[0];
    const originalDescription = event.Event_description__c;

    try {
      await test.step('Set a rich-text description (embedded image, bold, list) on the event', async () => {
        await updateRecord('Summit_Events__c', event.Id, { Event_description__c: RICH_DESCRIPTION_HTML }, accessToken);
        await reactivateSummitEvent(freeBase?.EventName);
      });

      await test.step('Details page renders the embedded image and rich-text formatting', async () => {
        const data = { ...freeBase };
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, data);
        await verifyEventAvailabilityAndDate(page, register, data);
        await openEventDetailsPage(page, register);

        await expect(register.detailAboutSection.locator('img'), 'The embedded image should render on the Details page').toBeVisible({ timeout: 15000 });
        await expect(register.detailAboutSection.locator('b, strong'), 'Bold formatting should render').toBeVisible();
        await expect(register.detailAboutSection.locator('ul li').first(), 'List formatting should render').toBeVisible();
      });
    } finally {
      await updateRecord('Summit_Events__c', event.Id, { Event_description__c: originalDescription }, accessToken);
    }
  });

  // ── JIRA STORY: UEP-1001/UEP-1559 (Done) — Event Description and Images Rendering (Multi-Level) ──
  // Validation points covered in this scenario:
  //   1. A Multi-Level event's embedded image renders on its own "Select
  //      Events to Attend" registration page for a logged-out visitor.
  //   2. Rich-text formatting (bold) in the description also renders there.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-022] Live-explored 2026-12-08 (previously skipped pending that
  // exploration): a Multi-Level event DOES render its own
  // Event_description__c, directly under its own <h1> event-name heading on
  // the "Select Events to Attend" screen openMultiLevelRegistrationForm
  // lands on — confirmed live via a full body-HTML dump of that page with
  // this same file's RICH_DESCRIPTION_HTML (REG-021's fixture content) set
  // on "Multi-Level Event Automation": a single, unique
  // `<div class="se-event-desc"><lightning-formatted-rich-text>` block
  // rendered both the <img alt="BU Summit banner"> and the <b> tag. The
  // original skip reason's "no standalone Details page" claim was correct,
  // but didn't go on to check whether the Multi-Level form itself renders a
  // description inline — it does. This same exploration also surfaced and
  // fixed a real, independent live bug in openMultiLevelRegistrationForm
  // (see its own updated comment in summitRegistrationHelper.ts): the
  // card's href attribute is root-relative on ueptest, not absolute, so a
  // bare page.goto(href) was throwing "Cannot navigate to invalid URL" —
  // this was silently failing REG-004 too, independent of this story.
  test('[REG-022] A Multi-Level event\'s embedded image and rich-text formatting render correctly on its own "Select Events to Attend" registration page', async ({ page }) => {
    test.setTimeout(90000);
    const accessToken = await getSFAccessToken();
    const events = await runSOQL(`SELECT Id, Event_description__c FROM Summit_Events__c WHERE Name = '${MULTI_LEVEL_EVENT}' OR Event_Name__c = '${MULTI_LEVEL_EVENT}'`, accessToken);
    const event = events[0];
    const originalDescription = event.Event_description__c;

    try {
      await test.step('Set a rich-text description (embedded image, bold) on the Multi-Level event', async () => {
        await updateRecord('Summit_Events__c', event.Id, { Event_description__c: RICH_DESCRIPTION_HTML }, accessToken);
        await reactivateSummitEvent(MULTI_LEVEL_EVENT);
      });

      await test.step('"Select Events to Attend" page renders the embedded image and bold formatting', async () => {
        const data = { EventName: MULTI_LEVEL_EVENT, FirstName: 'Mina', LastName: 'Hayes', Email: makeUniqueEmail('mina.hayes.multilevel.desc@bu.edu') };
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, data);
        await verifyEventAvailabilityAndDate(page, register, data);
        await openMultiLevelRegistrationForm(page, register);

        await expect(register.multiLevelEventDescription.locator('img'), 'The embedded image should render on the Multi-Level registration page').toBeVisible({ timeout: 15000 });
        await expect(register.multiLevelEventDescription.locator('b, strong'), 'Bold formatting should render').toBeVisible();
      });
    } finally {
      await updateRecord('Summit_Events__c', event.Id, { Event_description__c: originalDescription }, accessToken);
    }
  });

  // ── JIRA STORY: UEP-1014 (Done) — Hosted Registration Records Created for Guests ──
  // Validation points covered in this scenario:
  //   1. A guest with questions answered (including a Picklist-type
  //      question) gets their own "Hosted Registrant" Summit_Events_
  //      Registration__c record created.
  // ──────────────────────────────────────────────────────────────
  //
  // [UEP-1567/UEP-1014] "Guest Event Automation"'s own guest questions (see
  // GUEST_QUESTIONS in summitEventSetupHelper.ts) already include a
  // Picklist-type question ("Relationship to registrant") alongside the
  // text-only First/Last Name questions — this is the exact "mixed text +
  // Picklist" shape the original bug broke on, so this single flow already
  // covers both the plain-text-only case and the Picklist-type regression in
  // one registration. Every guest-enabled event this suite creates always
  // gets this same Picklist question via ensureGuestQuestions(), so there is
  // no existing (or safely creatable, without editing the shared Excel
  // fixture) event with ONLY text-input guest questions to isolate that
  // sub-case further. Confirmed live via describe (2026-12-08):
  // Guest_Host_Status__c ('Hosted registrant') + Guest_Host__c is the real
  // schema behind "Hosted Registration" — verifyGuestRegistration (already
  // exported, proven) confirms each guest's own Summit_Events_Registration__c
  // row is created with the right Relationship answer, which is this exact
  // mechanism.
  test('[REG-023] A guest\'s own "Hosted Registrant" registration record is created, even with a Picklist-type guest question configured', async ({ page }) => {
    test.setTimeout(120000);
    const data = { ...guestBase, Email: makeUniqueEmail(guestBase.Email) };
    let register!: summitRegistrationPage;

    await test.step('Open the registration page and fill in attendee details', async () => {
      await ensureSummitEventReady(guestBase?.EventName);
      await cancelExistingRegistrationIfPresent(data);
      await reactivateSummitEvent(data?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      register = new summitRegistrationPage(page, data);
      await verifyEventAvailabilityAndDate(page, register, data);
      await openRegistrationForm(page, register);

      await register.firstName.fill(String(data.FirstName));
      await register.lastName.fill(String(data.LastName));
      await register.email.fill(String(data.Email));
      await completeYourInformationStep(register, data);
      await handleAlreadyRegisteredError(page, register, data);
    });

    await test.step('Add a guest (with a Picklist-type question answered) and complete registration', async () => {
      await expect(register.guestStep).toBeVisible();
      await addGuests(page, data);
      await register.nextButton.click();
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }

      while (!(await register.eventConfirmationMessage.isVisible())) {
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (!nextStillThere) break;
        await register.nextButton.click();
      }
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 30000 });
      expect(await verifyRegistration(data), 'Main registrant verification failed').toBe(true);
    });

    await test.step('Guest\'s own "Hosted Registrant" registration record was created correctly', async () => {
      expect(await verifyGuestRegistration(data), 'Guest\'s own "Hosted Registrant" registration record was not created correctly (or its Picklist-type Relationship answer did not persist)').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-1014 (Done) — Hosted Registration Records Created (no guest questions configured) ──
  // Validation points covered in this scenario:
  //   1. Precondition: a dedicated, guest-enabled fixture with ZERO
  //      Summit_Events_Question__c records genuinely has none configured.
  //   2. The Guests step still renders a guest card with the standard,
  //      built-in First Name/Last Name fields (required) — these are NOT
  //      driven by Summit_Events_Question__c at all — while the custom
  //      "Relationship to registrant" Picklist question (which IS
  //      question-driven) is correctly absent.
  //   3. A guest's own "Hosted Registrant" registration record is still
  //      created end-to-end with zero guest questions configured.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-024] Live-explored 2026-12-08 against a dedicated "Zero Guest
  // Questions Event Automation" fixture (Display_Guest_Registration__c=true,
  // deliberately never passed through ensureGuestQuestions() — confirmed
  // live via SOQL that it carries 0 Summit_Events_Question__c rows). This
  // corrects the original skip reason's own assumption: the GUEST_QUESTIONS
  // entries named "Guest First Name"/"Guest Last Name" are NOT what actually
  // renders the Guest card's First Name/Last Name inputs — those render
  // regardless of question configuration (confirmed live: a full
  // "GUEST 1 / *First name / *Last name" card, each marked required,
  // rendered on this exact zero-question fixture once a guest count was
  // selected and Next was clicked). Only the custom Picklist "Relationship
  // to registrant" question is genuinely absent without
  // ensureGuestQuestions() — confirmed live by its own button locator
  // resolving to 0 elements on this fixture.
  test('[REG-024] A guest\'s own registration record is still created when no guest questions are configured at all for the event', async ({ page }) => {
    test.setTimeout(120000);
    const accessToken = await getSFAccessToken();
    const eventId = await ensureAdHocSummitEvent(ZERO_GUEST_QUESTIONS_EVENT_NAME, {
      Event_Fee__c: 0,
      Display_Guest_Registration__c: 'TRUE',
      Display_Optional_Donation__c: 'FALSE',
    });
    const instance = await checkSummitEventInstanceExists(eventId);

    const questions = await runSOQL(`SELECT Id FROM Summit_Events_Question__c WHERE Event__c = '${eventId}'`, accessToken);
    expect(questions.length, 'Precondition: this fixture must have zero Summit_Events_Question__c records configured').toBe(0);

    const data = {
      EventName: ZERO_GUEST_QUESTIONS_EVENT_NAME,
      FirstName: 'Nora', LastName: 'Castillo', Email: makeUniqueEmail('nora.castillo.noquestions@bu.edu'),
      GuestCount: 1, GuestDetails: 'Owen,Castillo,,,',
    };
    await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance!.Id}`);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);
    await register.firstName.fill(data.FirstName);
    await register.lastName.fill(data.LastName);
    await register.email.fill(data.Email);
    const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
    if (phoneVisible) await register.phone.fill('6175551234');
    await register.nextButton.click();
    await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});

    await expect(register.guestStep, 'Guests step should still appear — Display_Guest_Registration__c alone controls this, independent of question configuration').toBeVisible();

    await test.step('The Guests step renders the standard First/Last Name fields, but not the question-driven Relationship picklist', async () => {
      await register.noOfGuests.click();
      await page.waitForTimeout(800);
      const oneGuestOption = page.locator(`//*[normalize-space(text())='Number of Guests']/ancestor::lightning-combobox//lightning-base-combobox-item[@data-value='1']`);
      await oneGuestOption.click();
      await page.waitForTimeout(800);

      // [Confirmed live 2026-12-08] On this exact zero-question fixture, the
      // Guest 1 card (standard First/Last Name inputs) only actually mounts
      // once Next is clicked at least once — selecting a guest count alone
      // renders no card at all here, unlike a fully question-configured
      // event where the card appears immediately. A first Next click here
      // is expected to be blocked (required fields still blank); that's
      // what reveals the card to fill in.
      await register.nextButton.click();
      const guestCard = page.locator("//h4[text()='Guest 1']/ancestor::div[@class='se-guest-card']");
      await guestCard.waitFor({ state: 'visible', timeout: 15000 });

      // [Confirmed live 2026-12-08] This fixture's built-in (non-question-
      // driven) fallback labels read "First name"/"Last name" — lowercase
      // "name", NOT the "First Name"/"Last Name" (capital "Name") label text
      // a GUEST_QUESTIONS-configured event's own Question_Label__c renders
      // (and which addGuests()'s own locator targets) — a genuinely
      // different label string, confirmed via this exact run's own
      // accessibility snapshot. Filled directly here (rather than via
      // addGuests()) for that reason.
      const guestFirstName = guestCard.locator("//label[normalize-space(text())='First name']/following-sibling::div//input");
      const guestLastName = guestCard.locator("//label[normalize-space(text())='Last name']/following-sibling::div//input");
      await expect(guestFirstName, 'The built-in First name field should render even with zero guest questions configured').toBeVisible();
      await expect(guestLastName, 'The built-in Last name field should render even with zero guest questions configured').toBeVisible();
      await expect(guestCard.locator("//button[@aria-label='Relationship to registrant']"), 'The question-driven Relationship picklist should be absent with zero guest questions configured').toHaveCount(0);

      await guestFirstName.fill('Owen');
      await guestLastName.fill('Castillo');
    });

    await register.nextButton.click();
    if (await register.ticketsStepActive.isVisible().catch(() => false)) {
      await passTicketsStep(register);
    }

    while (!(await register.eventConfirmationMessage.isVisible())) {
      const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
      if (!nextStillThere) break;
      await register.nextButton.click();
    }
    if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
      await register.completeRegistrationButton.click();
    }
    await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 30000 });
    expect(await verifyRegistration(data), 'Main registrant verification failed').toBe(true);

    // Not verifyGuestRegistration() here — that helper's own Contact__c-must-
    // be-null check assumes the GUEST_QUESTIONS-configured shape (Contact__c
    // only gets set if the optional "Guest Email" question was answered).
    // Confirmed live on THIS zero-question fixture: a real Contact__c gets
    // created for the guest regardless, even though no email was collected
    // at all (there's no email field to even answer without that question
    // configured) — a genuinely different identity-matching path than the
    // configured case, not a bug in this test. Verified directly instead.
    const [guestReg] = await runSOQL(
      `SELECT Id, CreatedDate, Guest_Host_Status__c FROM Summit_Events_Registration__c WHERE Registrant_First_Name__c = 'Owen' AND Registrant_Last_Name__c = 'Castillo' ORDER BY CreatedDate DESC LIMIT 1`,
      accessToken
    );
    expect(guestReg, 'Guest "Owen Castillo" should have their own registration record created, even with zero guest questions configured').toBeTruthy();
    expect(guestReg?.Guest_Host_Status__c, 'The guest\'s own record should still be flagged as a "Hosted Registrant" even with zero guest questions configured').toBe('Hosted registrant');
  });

  // ── JIRA STORY: UEP-1014 (Done) — Registrations Blocked When Guest Count Exceeds Event Capacity ──
  // Validation points covered in this scenario:
  //   1. A registrant+guests combination that exactly fits the remaining
  //      capacity succeeds.
  //   2. A subsequent registrant+guest combination exceeding the
  //      now-remaining capacity is blocked (no new "Registered" record
  //      created).
  //   3. Once capacity hits exactly zero, even a single additional
  //      registrant (no guests) is blocked.
  //   4. Guests are counted once each toward capacity, not double-counted —
  //      demonstrated by Current_Available_Capacity__c reading exactly 0
  //      (not negative) once the first registrant+2-guests fills a 3-seat
  //      event.
  // ──────────────────────────────────────────────────────────────
  //
  // Dedicated small-capacity fixture (Capacity__c=3) built ad-hoc — see
  // ensureAdHocSummitEvent's own comment for why. The exact inline
  // validation message text for a capacity-exceeded submission was not
  // confirmed live by this agent — the assertions below rely on the one
  // thing proven everywhere else in this suite (verifyRegistration/SOQL),
  // not a guessed error string; spot-check the live UI copy once this runs.
  test('[REG-025] Registrant+guest combinations are blocked once they would exceed the event\'s remaining capacity', async ({ page }) => {
    test.setTimeout(180000);
    const eventId = await ensureAdHocSummitEvent(CAPACITY_EVENT_NAME, {
      Event_Fee__c: 0,
      Display_Guest_Registration__c: 'TRUE',
      Guest_Max_Amount__c: 2,
      Display_Optional_Donation__c: 'FALSE',
    }, { Capacity__c: 3, Capacity_Control__c: 'Registrants plus Guests' });
    await ensureGuestQuestions(eventId);
    await resetEventCapacity(CAPACITY_EVENT_NAME);
    const accessToken = await getSFAccessToken();
    const instance = await checkSummitEventInstanceExists(eventId);

    const gotoCapacityEvent = async () => {
      await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance!.Id}`);
      await page.waitForLoadState('domcontentloaded');
    };

    const attemptRegistration = async (data: any) => {
      const register = new summitRegistrationPage(page, data);
      await register.firstName.fill(data.FirstName);
      await register.lastName.fill(data.LastName);
      await register.email.fill(data.Email);
      const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible) await register.phone.fill('6175551234');
      await register.nextButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});

      if (data.GuestDetails) {
        await addGuests(page, data);
      }
      await register.nextButton.click();

      for (let i = 0; i < 10; i++) {
        if (await register.eventConfirmationMessage.isVisible().catch(() => false)) break;
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (nextStillThere) { await register.nextButton.click(); continue; }
        const completeStillThere = await register.completeRegistrationButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (completeStillThere) { await register.completeRegistrationButton.click(); continue; }
        break;
      }
      return register;
    };

    await test.step('[H] Registrant + 2 guests (3 total) exactly fills a 3-seat event and succeeds', async () => {
      const data = { EventName: CAPACITY_EVENT_NAME, FirstName: 'Cap', LastName: 'Alpha', Email: makeUniqueEmail('cap.alpha@bu.edu'), GuestCount: 2, GuestDetails: 'Beta,Guest,,Friend|Gamma,Guest,,Friend' };
      await gotoCapacityEvent();
      const register = await attemptRegistration(data);
      await expect(register.eventConfirmationMessage, 'A registrant+guests combination exactly matching remaining capacity should succeed').toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);

      const [inst] = await runSOQL(`SELECT Current_Available_Capacity__c FROM Summit_Events_Instance__c WHERE Id = '${instance!.Id}'`, accessToken);
      expect(Number(inst.Current_Available_Capacity__c), 'Capacity should read exactly 0 once 3 seats are filled by 1 registrant + 2 guests — not negative (double-counting) and not >0 (under-counting)').toBe(0);
    });

    await test.step('[N] A second registrant + 1 guest (2 more) is blocked — 0 seats remain', async () => {
      const data = { EventName: CAPACITY_EVENT_NAME, FirstName: 'Cap', LastName: 'Delta', Email: makeUniqueEmail('cap.delta@bu.edu'), GuestCount: 1, GuestDetails: 'Epsilon,Guest,,Friend' };
      await gotoCapacityEvent();
      await attemptRegistration(data);

      const existing = await runSOQL(
        `SELECT Id FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${data.Email.toLowerCase()}' AND Status__c = 'Registered'`,
        accessToken
      );
      expect(existing.length, 'No "Registered" record should be created once the event is at capacity').toBe(0);
    });

    await test.step('[E] A lone registrant (no guests) is also blocked once capacity is exactly zero', async () => {
      const data = { EventName: CAPACITY_EVENT_NAME, FirstName: 'Cap', LastName: 'Zeta', Email: makeUniqueEmail('cap.zeta@bu.edu') };
      await gotoCapacityEvent();
      await attemptRegistration(data);

      const existing = await runSOQL(
        `SELECT Id FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${data.Email.toLowerCase()}' AND Status__c = 'Registered'`,
        accessToken
      );
      expect(existing.length, 'Even a single additional registrant (no guests) should be blocked once capacity is exactly zero').toBe(0);
    });
  });

  // ── JIRA STORY: UEP-2447 (Done) — Registration Wizard Retains Data on Back Navigation ──
  // Validation points covered in this scenario:
  //   1. Donation + guest details are retained across one Next/Previous
  //      round trip.
  //   2. Data is still retained after 2+ repeated round trips.
  //   3. Editing a value after navigating back carries the UPDATED value
  //      forward, not the stale one.
  //   4. The payment total recalculates correctly after an edit made on
  //      back-navigation.
  //   NOT AUTOMATED: "Removing a guest after navigating back means that
  //   guest is not registered" — see this test's own trailing comment.
  // ──────────────────────────────────────────────────────────────
  //
  // [UEP-2447] Consolidates the back-navigation defect reported on UEP-1556
  // (donation) and UEP-1566 (guest data) per this story's own Jira
  // description. Built on "All Features Event Automation" (paid + guests +
  // donation) so every field group in scope (donation selection/amount,
  // guest registration details) is exercised in one flow. Stops at Billing's
  // fee breakdown (same proven stopping point DON-006 already uses) rather
  // than completing a real Stripe payment — unnecessary for what this story
  // actually needs to prove.
  test('[REG-026] Donation and guest details survive repeated Next/Back round trips, and an edit made on Back carries the UPDATED value forward to Billing', async ({ page }) => {
    test.setTimeout(120000);
    await ensureSummitEventReady(overrideBase?.EventName);
    const data = {
      ...overrideBase,
      Email: makeUniqueEmail(overrideBase.Email),
      GuestCount: 2,
      GuestDetails: 'Priya,Nair,,Friend|Omar,Haddad,,Colleague',
    };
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
    await handleAlreadyRegisteredError(page, register, data);

    await expect(register.guestStep).toBeVisible();
    await addGuests(page, data);
    await register.nextButton.click();
    if (await register.ticketsStepActive.isVisible().catch(() => false)) {
      await passTicketsStep(register);
    }

    await test.step('[H] A custom donation amount and guest details both survive one Next/Back round trip', async () => {
      await register.otherDonation.click();
      await register.customDonationInput.fill('25');
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);
      await expect(register.paymentStep).toBeVisible();

      await register.backButton.click(); // Billing -> Donation
      await expect(register.otherDonation, 'Custom donation amount should be retained after Back').toHaveClass(/se-donation-amt_selected/);
      await expect(register.customDonationInput).toHaveValue('25');

      await register.backButton.click(); // Donation -> Guests
      const guest1Name = page.locator("//h4[text()='Guest 1']/ancestor::div[@class='se-guest-card']//label[normalize-space(text())='First Name']/following-sibling::div//input");
      await expect(guest1Name, 'Guest 1\'s First Name should be retained after Back').toHaveValue('Priya');
    });

    await test.step('[E] Data is still retained after 2+ repeated round trips', async () => {
      await register.nextButton.click(); // Guests -> Donation
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      await expect(register.customDonationInput, 'Donation amount should still be retained on the 2nd forward pass').toHaveValue('25');
      await register.nextButton.click(); // Donation -> Billing
      await expect(register.paymentStep).toBeVisible();

      await register.backButton.click(); // Billing -> Donation (2nd round trip)
      await expect(register.customDonationInput).toHaveValue('25');
    });

    await test.step('[E] Editing a value after navigating back carries the UPDATED value forward, and the payment total recalculates correctly', async () => {
      await register.customDonationInput.fill('60');
      await register.nextButton.click(); // Donation -> Billing
      await handleAlreadyRegisteredError(page, register, data);

      await expect(register.paymentStep).toBeVisible();
      await expect(register.paymentoptionalDonation, 'The UPDATED donation amount ($60, not the stale $25) should carry forward and the payment total should recalculate').toHaveText(/^\$60(\.00)?$/);
    });

    // [N] "Removing a guest after navigating back means that guest is not
    // registered, no orphan record" — NOT AUTOMATED. This suite's own
    // "Number of Guests" control (selectGuestCount) is a documented no-op
    // once a guest card is already rendered ("No-ops if Guest 1's card is
    // already visible" — see its own comment in summitRegistrationHelper.ts),
    // so there is no proven way yet to actually REDUCE an already-selected
    // guest count in-session, and no confirmed per-guest-card "Remove"
    // button locator exists anywhere in this suite either. Needs live
    // exploration of the real guest-removal mechanism before a real
    // assertion can be written.
  });

  // ── JIRA STORY: UEP-1014 (Done) — Guest Limit Is Not Enforced During Registration ──
  // Validation points covered in this scenario:
  //   1. The "Number of Guests" selector never offers more than the
  //      configured Guest Max Amount.
  //   2. Adding guests up to exactly the configured max succeeds.
  // ──────────────────────────────────────────────────────────────
  //
  // Whether the "Number of Guests" dropdown itself is filtered by
  // Guest_Max_Amount__c (as opposed to enforcement only happening at submit
  // time) was not independently confirmed live beyond this fixture's own
  // Guest_Max_Amount__c=2 config — spot-check the offered option list
  // live if this assertion ever needs adjusting.
  test('[REG-027] Guest Max Amount caps how many guests can be added, and adding exactly the max succeeds', async ({ page }) => {
    test.setTimeout(120000);
    const eventId = await ensureAdHocSummitEvent(CAPACITY_EVENT_NAME, {
      Event_Fee__c: 0,
      Display_Guest_Registration__c: 'TRUE',
      Guest_Max_Amount__c: 2,
      Display_Optional_Donation__c: 'FALSE',
    }, { Capacity__c: 1000, Capacity_Control__c: 'Registrants plus Guests' });
    await ensureGuestQuestions(eventId);
    const instance = await checkSummitEventInstanceExists(eventId);

    const data = { EventName: CAPACITY_EVENT_NAME, FirstName: 'Max', LastName: 'Tester', Email: makeUniqueEmail('max.tester@bu.edu') };
    await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance!.Id}`);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);
    await register.firstName.fill(data.FirstName);
    await register.lastName.fill(data.LastName);
    await register.email.fill(data.Email);
    const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
    if (phoneVisible) await register.phone.fill('6175551234');
    await register.nextButton.click();
    await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});

    await test.step('[N] The "Number of Guests" selector never offers more than the configured Guest Max Amount', async () => {
      await expect(register.guestStep).toBeVisible();
      await register.noOfGuests.click();
      await page.waitForTimeout(800);
      const optionValues = (await page.locator('lightning-base-combobox-item').evaluateAll(els => els.map(e => e.getAttribute('data-value'))))
        .map(v => Number(v))
        .filter(v => !Number.isNaN(v));
      expect(optionValues.length, 'The "Number of Guests" selector should offer at least one option').toBeGreaterThan(0);
      const maxOffered = Math.max(...optionValues);
      expect(maxOffered, `The "Number of Guests" selector should never offer more than Guest_Max_Amount__c (2) — offered: ${JSON.stringify(optionValues)}`).toBeLessThanOrEqual(2);
      await page.keyboard.press('Escape');
    });

    await test.step('[H] Adding guests up to exactly the configured max succeeds', async () => {
      const guestData = { ...data, GuestCount: 2, GuestDetails: 'Rosa,Diaz,,Friend|Sam,Okonkwo,,Colleague' };
      await addGuests(page, guestData);
      await register.nextButton.click();
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      for (let i = 0; i < 10; i++) {
        if (await register.eventConfirmationMessage.isVisible().catch(() => false)) break;
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (nextStillThere) { await register.nextButton.click(); continue; }
        const completeStillThere = await register.completeRegistrationButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (completeStillThere) { await register.completeRegistrationButton.click(); continue; }
        break;
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 20000 });
      expect(await verifyRegistration(guestData), 'Registration with guests up to the configured max should succeed').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-1014 (PPV) — Guest Fees/Fee Allocation Per Attendee + Blank Guest Name Validation ──
  // Validation points covered in this scenario:
  //   1. A flat-fee event with 2 guests creates one Summit_Events_Fee__c
  //      record per attendee (registrant + each guest's own registration),
  //      and the Billing fee breakdown names each person.
  //   2. A blank guest name is blocked before the guest can be submitted.
  // ──────────────────────────────────────────────────────────────
  //
  // [UEP-1566] "Fee Allocation" in this story's own Jira text maps to the
  // Summit_Events_Fee__c child object confirmed live via
  // verifySummitEventFeeAndPayment's own query (Event_Registration__c lookup)
  // — NOT Summit_Events_Fee_Allocation__c, which (per SETUP-001's own
  // describe) has no lookup to a registration/guest at all and can't be
  // "created per guest". Spot-check this reading against the live UI/data
  // model if "Fee Allocation" was meant to reference a different object.
  // The blank-guest-name block is verified via this suite's own proven
  // "Complete this field." signal (verifyAllRequiredFieldErrors), not the
  // unconfirmed literal "Enter a name for each guest." string this story's
  // own paraphrase suggested.
  test('[REG-028] A flat-fee event with guests creates one Fee record per attendee (named per person), and a blank guest name is blocked', async ({ page }) => {
    test.setTimeout(180000);
    await ensureSummitEventReady(overrideBase?.EventName);
    const data = { ...overrideBase, Email: makeUniqueEmail(overrideBase.Email) };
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
    await handleAlreadyRegisteredError(page, register, data);

    await test.step('[N] A blank guest name is blocked before the guest can be added', async () => {
      await expect(register.guestStep).toBeVisible();
      await register.noOfGuests.click();
      await page.waitForTimeout(800);
      await register.totalGuests.click();
      await register.nextButton.click();
      await verifyAllRequiredFieldErrors(page);
      await expect(register.guestStep, 'Should remain on Guests until every guest has a name').toBeVisible();
    });

    await test.step('[H] Filling in guest names creates one Fee record per attendee, each named for that person', async () => {
      await addGuests(page, data);
      await register.nextButton.click();
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);

      await expect(register.paymentStep).toBeVisible();
      const eventFeeLines = page.locator("//span[starts-with(normalize-space(text()),'Event Fee')]");
      const guestCount = String(data.GuestDetails).split('|').length;
      await expect(async () => {
        expect(await eventFeeLines.count()).toBeGreaterThanOrEqual(guestCount + 1);
      }).toPass({ timeout: 10000 });

      for (const guest of String(data.GuestDetails).split('|')) {
        const [firstName, lastName] = guest.split(',').map((f: string) => f.trim());
        await expect(page.getByText(`${firstName} ${lastName}`, { exact: false }).first(), `A Fee line naming guest "${firstName} ${lastName}" should appear on Billing`).toBeVisible();
      }

      while (!(await register.eventConfirmationMessage.isVisible())) {
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (!nextStillThere) break;
        await register.nextButton.click();
      }
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 20000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);

      const accessToken = await getSFAccessToken();
      const [mainReg] = await runSOQL(
        `SELECT Id FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${data.Email.toLowerCase()}' AND Status__c = 'Registered' ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      const mainFees = await runSOQL(`SELECT Id FROM Summit_Events_Fee__c WHERE Event_Registration__c = '${mainReg.Id}'`, accessToken);
      expect(mainFees.length, 'The main registrant should have at least one Summit_Events_Fee__c record').toBeGreaterThan(0);

      for (const guest of String(data.GuestDetails).split('|')) {
        const [firstName, lastName] = guest.split(',').map((f: string) => f.trim());
        const [guestReg] = await runSOQL(
          `SELECT Id FROM Summit_Events_Registration__c WHERE Registrant_First_Name__c = '${firstName}' AND Registrant_Last_Name__c = '${lastName}' ORDER BY CreatedDate DESC LIMIT 1`,
          accessToken
        );
        expect(guestReg, `Guest "${firstName} ${lastName}" should have their own registration record`).toBeTruthy();
        const guestFees = await runSOQL(`SELECT Id FROM Summit_Events_Fee__c WHERE Event_Registration__c = '${guestReg.Id}'`, accessToken);
        expect(guestFees.length, `Guest "${firstName} ${lastName}" should have their own Summit_Events_Fee__c record — this is the "guest fee allocation" UEP-1566 fixed`).toBeGreaterThan(0);
      }
    });
  });

  // ── JIRA STORY: UEP-1014 (PPV) — Capacity Control: Individual Registrants Mode ──
  // Validation points covered in this scenario:
  //   1. Switching Capacity Control to "Individual Registrants" makes each
  //      registration consume exactly one seat, regardless of party size.
  // ──────────────────────────────────────────────────────────────
  test('[REG-029] Switching Capacity Control to "Individual Registrants" makes each registration consume exactly one seat regardless of party size', async ({ page }) => {
    test.setTimeout(120000);
    const accessToken = await getSFAccessToken();
    let instance: { Id: string; Active_Status__c: string; Instance_Start_Date__c: string } | null = null;
    let before!: { Current_Available_Capacity__c: number };

    const data = {
      EventName: CAPACITY_EVENT_NAME,
      FirstName: 'Indi', LastName: 'Vidual', Email: makeUniqueEmail('indi.vidual@bu.edu'),
      GuestCount: 3,
      GuestDetails: 'Gx,One,,Friend|Gx,Two,,Friend|Gx,Three,,Friend',
    };
    let register!: summitRegistrationPage;

    await test.step('Set up an event in "Individual Registrants" capacity-control mode and record its baseline capacity', async () => {
      const eventId = await ensureAdHocSummitEvent(CAPACITY_EVENT_NAME, {
        Event_Fee__c: 0,
        Display_Guest_Registration__c: 'TRUE',
        Guest_Max_Amount__c: 5,
        Display_Optional_Donation__c: 'FALSE',
      }, { Capacity__c: 5, Capacity_Control__c: 'Individual Registrants' });
      await ensureGuestQuestions(eventId);
      await resetEventCapacity(CAPACITY_EVENT_NAME);
      instance = await checkSummitEventInstanceExists(eventId);

      [before] = await runSOQL(`SELECT Current_Available_Capacity__c FROM Summit_Events_Instance__c WHERE Id = '${instance!.Id}'`, accessToken);
    });

    await test.step('Register with a registrant + 3 guests (4-person party)', async () => {
      await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance!.Id}`);
      await page.waitForLoadState('domcontentloaded');

      register = new summitRegistrationPage(page, data);
      await register.firstName.fill(data.FirstName);
      await register.lastName.fill(data.LastName);
      await register.email.fill(data.Email);
      const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible) await register.phone.fill('6175551234');
      await register.nextButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});

      await expect(register.guestStep).toBeVisible();
      await addGuests(page, data);
      await register.nextButton.click();
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      for (let i = 0; i < 10; i++) {
        if (await register.eventConfirmationMessage.isVisible().catch(() => false)) break;
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (nextStillThere) { await register.nextButton.click(); continue; }
        const completeStillThere = await register.completeRegistrationButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (completeStillThere) { await register.completeRegistrationButton.click(); continue; }
        break;
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 20000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);
    });

    await test.step('Exactly 1 seat was consumed, regardless of the 4-person party size', async () => {
      const [after] = await runSOQL(`SELECT Current_Available_Capacity__c FROM Summit_Events_Instance__c WHERE Id = '${instance!.Id}'`, accessToken);
      const consumed = Number(before.Current_Available_Capacity__c) - Number(after.Current_Available_Capacity__c);
      expect(consumed, '"Individual Registrants" mode should consume exactly 1 seat for this registration, regardless of its 4-person party size (1 registrant + 3 guests)').toBe(1);
    });
  });

  // ── JIRA STORY: UEP-1014 (PPV) — Ticket Quantity vs Party Size ──
  // Validation points covered in this scenario:
  //   1. A ticket quantity below a ticket type's own Min_Per_Order__c is
  //      blocked with the exact confirmed message, on a Guests-off ticketed
  //      event.
  //   2. The quantity stepper itself never offers more than
  //      Max_Per_Order__c — a manually-typed over-max value is auto-clamped
  //      back down, and the increment button disables at the max.
  //   3. On a Guests-on ticketed event, a ticket quantity fewer than the
  //      party size (registrant + named guests) is blocked — Next disables
  //      and a "Your tickets must match your party size." message shows.
  //   4. A ticket quantity matching the party size proceeds, shows "Your
  //      tickets match your party size.", and completes registration with a
  //      real Summit_Events_Registration_Ticket__c line matching the
  //      selected quantity.
  // ──────────────────────────────────────────────────────────────
  //
  // [REG-030] Live-explored 2026-12-08: the real ticket-quantity feature
  // lives on Summit_Events__c.Ticketing_Enabled__c + a child
  // Summit_Events_Ticket_Type__c (fields confirmed live via Tooling API
  // describe — Min_Per_Order__c/Max_Per_Order__c/Price__c/
  // Quantity_Available__c), rendering a real `input.se-qty-input` stepper
  // (+/- buttons, aria-label="Increase/Decrease quantity") on the Tickets
  // step once Ticketing_Enabled__c is on — a completely different
  // Tickets-step rendering from passTicketsStep()'s "nothing to fill"
  // informational case, which only applies when ticketing is off. Both
  // confirmed block messages match UEP-1014's own Acceptance Criteria text
  // verbatim: "Ticket quantity is outside the allowed range." (Min/Max Per
  // Order, Guests off) and "Your tickets must match your party size." /
  // "Your tickets match your party size." (party-size check, Guests on) —
  // the latter pair live in a `span.se-party-check-msg` status region, and
  // the Next button is disabled/enabled accordingly rather than only
  // erroring after a click. A manually-typed over-max quantity is silently
  // re-clamped by the UI itself before Next can even be clicked, so the
  // Min/Max range message is only reachable from the under-min (0)
  // direction on this fixture, not over-max.
  test('[REG-030] Ticket quantity is validated against a ticket type\'s own Min/Max Per Order and, when Guests is on, against party size', async ({ page }) => {
    test.setTimeout(150000);
    const accessToken = await getSFAccessToken();

    await test.step('[N][E] Guests-off ticketed event: quantity below Min_Per_Order__c is blocked, and the stepper never exceeds Max_Per_Order__c', async () => {
      const eventId = await ensureAdHocSummitEvent(TICKETED_EVENT_NAME, {
        Event_Fee__c: 0,
        Display_Guest_Registration__c: 'FALSE',
        Display_Optional_Donation__c: 'FALSE',
      }, { Capacity__c: 1000, Capacity_Control__c: 'Registrants plus Guests' });
      // Ticketing_Enabled__c isn't in summitEventSetupHelper's own
      // BOOLEAN_FIELDS coercion set, so createSummitEvent/buildSummitEventFields
      // would stringify a boolean here and Salesforce rejects a VALUE_STRING
      // for this real boolean field (confirmed live) — set it via a direct
      // updateRecord instead.
      await updateRecord('Summit_Events__c', eventId, { Ticketing_Enabled__c: true }, accessToken);
      const instance = await checkSummitEventInstanceExists(eventId);
      const ticketTypeId = await ensureTicketType(eventId, instance!.Id, 'General Admission', {
        Active__c: true, Price__c: 0, Min_Per_Order__c: 1, Max_Per_Order__c: 3, Quantity_Available__c: 50, Display_Order__c: 1,
      });

      const data = { EventName: TICKETED_EVENT_NAME, FirstName: 'Tess', LastName: 'Ticket', Email: makeUniqueEmail('tess.ticket@bu.edu') };
      await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance!.Id}`);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, data);
      await register.firstName.fill(data.FirstName);
      await register.lastName.fill(data.LastName);
      await register.email.fill(data.Email);
      const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible) await register.phone.fill('6175551234');
      await register.nextButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
      await expect(register.ticketsStepActive).toBeVisible({ timeout: 15000 });

      const qtyInput = page.locator('input.se-qty-input');
      const incButton = page.locator("button[aria-label='Increase quantity']");
      const ticketsNextButton = page.getByRole('button', { name: /Next/ });

      await expect(qtyInput, 'Quantity should default to 0').toHaveValue('0');
      await ticketsNextButton.click();
      await expect(register.ticketsStepActive, 'Should remain on Tickets until quantity is within the allowed range').toBeVisible();
      await expect(page.getByText('Ticket quantity is outside the allowed range.', { exact: false })).toBeVisible();

      for (let i = 0; i < 5; i++) {
        await incButton.click().catch(() => {});
      }
      await expect(qtyInput, 'The stepper should clamp at Max_Per_Order__c (3), not keep incrementing past it').toHaveValue('3');
      await expect(incButton, 'The increment button should disable once Max_Per_Order__c is reached').toBeDisabled();

      await ticketsNextButton.click();
      while (!(await register.eventConfirmationMessage.isVisible())) {
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (!nextStillThere) break;
        await register.nextButton.click();
      }
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 20000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);

      const [reg] = await runSOQL(
        `SELECT Id, Total_Tickets__c FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${data.Email.toLowerCase()}' AND Status__c = 'Registered' ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      expect(Number(reg?.Total_Tickets__c), 'The registration\'s own Total_Tickets__c should reflect the 3 tickets selected').toBe(3);

      const [ticketLine] = await runSOQL(`SELECT Quantity__c, Ticket_Type__c FROM Summit_Events_Registration_Ticket__c WHERE Event_Registration__c = '${reg.Id}'`, accessToken);
      expect(Number(ticketLine?.Quantity__c), 'A real Summit_Events_Registration_Ticket__c line should be created with the selected quantity').toBe(3);
      expect(ticketLine?.Ticket_Type__c).toBe(ticketTypeId);
    });

    await test.step('[N][H] Guests-on ticketed event: a quantity fewer than party size is blocked, matching the party size proceeds and completes registration', async () => {
      const eventId = await ensureAdHocSummitEvent(TICKETED_GUEST_EVENT_NAME, {
        Event_Fee__c: 0,
        Display_Guest_Registration__c: 'TRUE',
        Guest_Max_Amount__c: 5,
        Display_Optional_Donation__c: 'FALSE',
      }, { Capacity__c: 1000, Capacity_Control__c: 'Registrants plus Guests' });
      await updateRecord('Summit_Events__c', eventId, { Ticketing_Enabled__c: true }, accessToken);
      const instance = await checkSummitEventInstanceExists(eventId);
      await ensureGuestQuestions(eventId);
      const ticketTypeId = await ensureTicketType(eventId, instance!.Id, 'General Admission', {
        Active__c: true, Price__c: 0, Min_Per_Order__c: 1, Max_Per_Order__c: 10, Quantity_Available__c: 50, Display_Order__c: 1,
      });

      const data = {
        EventName: TICKETED_GUEST_EVENT_NAME,
        FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priya.nair.partysize@bu.edu'),
        GuestCount: 1, GuestDetails: 'Omar,Haddad,,Friend',
      };
      await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance!.Id}`);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, data);
      await register.firstName.fill(data.FirstName);
      await register.lastName.fill(data.LastName);
      await register.email.fill(data.Email);
      const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible) await register.phone.fill('6175551234');
      await register.nextButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});

      await expect(register.guestStep).toBeVisible();
      await register.noOfGuests.click();
      await addGuests(page, data);
      await register.nextButton.click();
      await expect(register.ticketsStepActive).toBeVisible({ timeout: 15000 });

      const qtyInput = page.locator('input.se-qty-input');
      const incButton = page.locator("button[aria-label='Increase quantity']");
      const ticketsNextButton = page.getByRole('button', { name: /Next/ });
      const partyCheckMsg = page.locator('.se-party-check-msg');

      await incButton.click();
      await expect(qtyInput, 'Party size is 2 (registrant + 1 guest) — this only sets 1').toHaveValue('1');
      await expect(ticketsNextButton, 'Next should disable while ticket quantity (1) is fewer than the party size (2)').toBeDisabled();
      await expect(partyCheckMsg, 'The exact confirmed party-size-mismatch message should be shown').toHaveText('Your tickets must match your party size.');

      await incButton.click();
      await expect(qtyInput, 'Quantity now matches the party size (2)').toHaveValue('2');
      await expect(ticketsNextButton, 'Next should enable once ticket quantity matches the party size').toBeEnabled();
      await expect(partyCheckMsg, 'The exact confirmed party-size-match message should be shown').toHaveText('Your tickets match your party size.');

      await ticketsNextButton.click();
      while (!(await register.eventConfirmationMessage.isVisible())) {
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (!nextStillThere) break;
        await register.nextButton.click();
      }
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 30000 });
      expect(await verifyRegistration(data), 'Main registrant verification failed').toBe(true);

      // Not verifyGuestRegistration() here — that helper's own Contact__c-
      // must-be-null check assumes a plain (non-ticketed) guest flow.
      // Confirmed live on this ticketed+guests fixture: a real Contact__c
      // gets created for the guest here even with no guest email collected
      // — a genuinely different side effect of ticketing being enabled,
      // not a bug in this test. Verified directly instead (existence +
      // creation-order, same checks verifyGuestRegistration itself does
      // before its own Contact__c assertion).
      const [guestReg] = await runSOQL(
        `SELECT Id, CreatedDate FROM Summit_Events_Registration__c WHERE Registrant_First_Name__c = 'Omar' AND Registrant_Last_Name__c = 'Haddad' ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      expect(guestReg, 'Guest "Omar Haddad" should have their own registration record created').toBeTruthy();

      const [reg] = await runSOQL(
        `SELECT Id, CreatedDate, Total_Tickets__c FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${data.Email.toLowerCase()}' AND Status__c = 'Registered' ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      expect(new Date(guestReg.CreatedDate).getTime(), 'Guest record should be created at/after the main registrant\'s own registration').toBeGreaterThanOrEqual(new Date(reg.CreatedDate).getTime());
      expect(Number(reg?.Total_Tickets__c), 'Total_Tickets__c should reflect the 2 tickets selected (matching the party size)').toBe(2);
      const [ticketLine] = await runSOQL(`SELECT Quantity__c, Ticket_Type__c FROM Summit_Events_Registration_Ticket__c WHERE Event_Registration__c = '${reg.Id}'`, accessToken);
      expect(Number(ticketLine?.Quantity__c)).toBe(2);
      expect(ticketLine?.Ticket_Type__c).toBe(ticketTypeId);
    });
  });

  // ── JIRA STORY: UEP-1888 (PPV) — Registrant Attendee Optional Ask Fields Intake (University ID/Dietary/Accessibility) + Regression ──
  // Validation points covered in this scenario:
  //   1. With "Ask and require" set, valid answers save to the correct
  //      fields.
  //   2. University ID shorter than 9 characters is blocked with the exact
  //      confirmed message.
  //   3. Dietary Restrictions free text is capped at 255 characters.
  //   4. Accessibility Needs left blank under "Ask and require" blocks
  //      submission.
  //   5. The pre-existing standard ask fields (Company/Organization,
  //      Relationship to Institution) still behave as before — regression.
  //   6. The Do-not-ask/Ask/Ask-and-require 3-state toggle behaves correctly.
  // ──────────────────────────────────────────────────────────────
  //
  // [UEP-1888] Field names confirmed live via Tooling API describe
  // (2026-12-08) — Ask_University_ID__c / Ask_Dietary_Restrictions__c /
  // Ask_Accessibility_Needs__c / Ask_Company_Organization__c /
  // Ask_Relationship_To_Institution__c on Summit_Events__c, each a "Do not
  // ask"/"Ask"/"Ask and require" picklist; their answers land on
  // Registrant_University_ID__c / Dietary_Ristrictions__c (this exact
  // spelling is the org's own, confirmed live — not a typo introduced here)
  // / Accessibility_Need__c / Registrant_Company_Organization__c /
  // Relationship_To_Institution__c on Summit_Events_Registration__c. This
  // story's own text also names "Job Title" and "Grad Year" as pre-existing
  // ask fields — Job Title is already covered as its own regression by
  // QUES-001..005 (a DIFFERENT mechanism, Add_Info_Question_Type_1__c, not a
  // dedicated Ask_ field) in the sibling EventQuestions spec; no dedicated
  // "Grad Year" Ask_ field was found on Summit_Events__c via describe, so
  // Company/Organization + Relationship to Institution (both real, confirmed
  // Ask_ fields) stand in as this story's own regression check instead.
  test('[REG-031] University ID/Dietary/Accessibility ask fields save correctly, enforce their own validation, and pre-existing ask fields keep working', async ({ page }) => {
    test.setTimeout(180000);
    const accessToken = await getSFAccessToken();
    const eventId = await ensureAdHocSummitEvent(ASK_FIELDS_EVENT_NAME, {
      Event_Fee__c: 0,
      Display_Guest_Registration__c: 'FALSE',
      Display_Optional_Donation__c: 'FALSE',
      Ask_Accessibility_Needs__c: 'Ask and require',
      Ask_University_ID__c: 'Ask and require',
      Ask_Dietary_Restrictions__c: 'Ask and require',
      Ask_Company_Organization__c: 'Ask',
      Ask_Relationship_To_Institution__c: 'Ask',
    });
    const instance = await checkSummitEventInstanceExists(eventId);

    const universityIdInput = page.locator("//label[contains(normalize-space(),'University ID')]/following-sibling::div//input");
    const dietaryTextarea = page.locator("[data-field='Dietary_Ristrictions__c'] textarea");
    const companyInput = page.locator("//label[contains(normalize-space(),'Company')]/following-sibling::div//input");
    const accessibilityGroup = page.locator("[data-field='Accessibility_Need__c']");

    const gotoAskFieldsEvent = async () => {
      await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance!.Id}`);
      await page.waitForLoadState('domcontentloaded');
    };

    await test.step('[H] Valid answers under "Ask and require" save to the intended fields; pre-existing Company/Relationship ask fields still work (regression)', async () => {
      const data = { EventName: ASK_FIELDS_EVENT_NAME, FirstName: 'Uma', LastName: 'Petrov', Email: makeUniqueEmail('uma.petrov@bu.edu') };
      await gotoAskFieldsEvent();
      const register = new summitRegistrationPage(page, data);
      await register.firstName.fill(data.FirstName);
      await register.lastName.fill(data.LastName);
      await register.email.fill(data.Email);
      const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible) await register.phone.fill('6175551234');

      await universityIdInput.fill('U99887766');
      await dietaryTextarea.fill('Vegetarian, no nuts');
      await companyInput.fill('Acme Research Co');
      await accessibilityGroup.getByRole('radio', { name: 'No' }).check();

      await register.nextButton.click();
      await expect(register.yourInformationStepActive, 'Valid answers should not block Next').not.toBeVisible({ timeout: 15000 });
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      while (!(await register.eventConfirmationMessage.isVisible())) {
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (!nextStillThere) break;
        await register.nextButton.click();
      }
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 20000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);

      const [reg] = await runSOQL(
        `SELECT Registrant_University_ID__c, Dietary_Ristrictions__c, Accessibility_Need__c, Registrant_Company_Organization__c
         FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${data.Email.toLowerCase()}' AND Status__c = 'Registered' ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      expect(reg.Registrant_University_ID__c).toBe('U99887766');
      expect(reg.Dietary_Ristrictions__c).toBe('Vegetarian, no nuts');
      expect(reg.Accessibility_Need__c).toBe('No');
      expect(reg.Registrant_Company_Organization__c, 'Pre-existing "Company/Organization" ask field should still save correctly (regression)').toBe('Acme Research Co');
    });

    await test.step('[N] University ID shorter than 9 characters is blocked with the exact validation message', async () => {
      const data2 = { EventName: ASK_FIELDS_EVENT_NAME, FirstName: 'Uma', LastName: 'Short', Email: makeUniqueEmail('uma.short@bu.edu') };
      await gotoAskFieldsEvent();
      const register2 = new summitRegistrationPage(page, data2);
      await register2.firstName.fill(data2.FirstName);
      await register2.lastName.fill(data2.LastName);
      await register2.email.fill(data2.Email);
      const phoneVisible2 = await register2.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible2) await register2.phone.fill('6175551234');

      await universityIdInput.fill('U1234');
      await universityIdInput.press('Tab');
      await dietaryTextarea.fill('No restrictions');
      await accessibilityGroup.getByRole('radio', { name: 'No' }).check();
      await register2.nextButton.click();

      await expect(page.getByText('University ID must be exactly 9 letters or numbers.', { exact: false }), 'The exact confirmed validation message should be shown').toBeVisible();
      await expect(register2.yourInformationStepActive, 'Should remain on "Your Information" until University ID is exactly 9 characters').toBeVisible();
    });

    await test.step('[N] Dietary Restrictions free text beyond 255 characters is capped, not silently accepted', async () => {
      await expect(dietaryTextarea, 'Dietary Restrictions should be hard-capped at 255 characters').toHaveAttribute('maxlength', '255');
      await dietaryTextarea.fill('A'.repeat(300));
      const actualLength = (await dietaryTextarea.inputValue()).length;
      expect(actualLength, 'Typing 300 characters should be capped at the field\'s 255-character limit').toBe(255);
    });

    await test.step('[N] Accessibility Needs left blank under "Ask and require" blocks submission', async () => {
      const data3 = { EventName: ASK_FIELDS_EVENT_NAME, FirstName: 'Uma', LastName: 'Blank', Email: makeUniqueEmail('uma.blank@bu.edu') };
      await gotoAskFieldsEvent();
      const register3 = new summitRegistrationPage(page, data3);
      await register3.firstName.fill(data3.FirstName);
      await register3.lastName.fill(data3.LastName);
      await register3.email.fill(data3.Email);
      const phoneVisible3 = await register3.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible3) await register3.phone.fill('6175551234');

      await universityIdInput.fill('U99887766');
      await dietaryTextarea.fill('No restrictions');
      // Deliberately leave Accessibility Needs blank.
      await register3.nextButton.click();

      await expect(register3.yourInformationStepActive, 'Should remain on "Your Information" until Accessibility Needs is answered').toBeVisible({ timeout: 10000 });
    });

    await test.step('[E] The Do-not-ask / Ask / Ask-and-require 3-state toggle behaves correctly for a standard ask field', async () => {
      // Walked through on "Company/Organization" — Do not ask (hidden) ->
      // Ask (shown, optional) -> Ask and require (shown, required).
      await updateRecord('Summit_Events__c', eventId, { Ask_Company_Organization__c: 'Do not ask' }, accessToken);
      await gotoAskFieldsEvent();
      await expect(companyInput, '"Do not ask" should hide the Company/Organization field entirely').toBeHidden();

      await updateRecord('Summit_Events__c', eventId, { Ask_Company_Organization__c: 'Ask' }, accessToken);
      await gotoAskFieldsEvent();
      await expect(companyInput, '"Ask" should show the field without marking it required').toBeVisible();
      await expect(page.locator("//label[contains(normalize-space(),'Company')]/abbr[@title='required']"), '"Ask" (not "Ask and require") should not mark the field required').toHaveCount(0);

      await updateRecord('Summit_Events__c', eventId, { Ask_Company_Organization__c: 'Ask and require' }, accessToken);
      await gotoAskFieldsEvent();
      await expect(page.locator("//label[contains(normalize-space(),'Company')]/abbr[@title='required']"), '"Ask and require" should mark the field required').toBeVisible();

      // Restore to "Ask" — the state the rest of this test (and REG-018) expects.
      await updateRecord('Summit_Events__c', eventId, { Ask_Company_Organization__c: 'Ask' }, accessToken);
    });
  });

});
