import { test, expect } from '@playwright/test';
import { tag, label } from 'allure-js-commons';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  openMultiLevelRegistrationForm,
  selectMultiLevelInstances,
  completeMultiLevelYourInformationStep,
  verifyMultiLevelRegistrationRecords,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  clickPayButtonWithRetry,
  checkPersonAccountExists,
  findMatchingPersonAccount,
  deletePersonAccountById,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft, getSummitEventInstanceRows } from '../../../utils/summitHelpers/summitEventSetupHelper';

// Consolidates MLVL-001 .. MLVL-004, reusing the exact proven flows from
// UEP-SUMMIT-11/27/31/51.
const EVENT_NAME = 'Multi-Level Event Automation';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test.describe('Multi-Level Events', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(EVENT_NAME);
  });

  test('Multi-Level Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(EVENT_NAME);
    expect(eventId).toBeTruthy();
  });

  // ── JIRA STORY: UEP-1020 (Done) — Multi-Level Event Registration ──
  // Validation points covered in this scenario:
  //   1. Every configured instance displays with its date/time in the
  //      format "<Title>, M/D/YYYY, ...".
  //   2. Every instance's checkbox is enabled/selectable.
  // ──────────────────────────────────────────────────────────────
  test('[MLVL-003] All available event instances display with date/time and are individually selectable', async ({ page }) => {
    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);

    await test.step('Open the Multi-Level registration form', async () => {
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
    });

    await test.step('Verify every instance displays with date/time and is selectable', async () => {
      const instanceRows = getSummitEventInstanceRows(EVENT_NAME);
      expect(instanceRows.length).toBeGreaterThan(0);

      for (const row of instanceRows) {
        const title = row.Instance_Title__c;
        const checkboxWithDate = page.getByRole('checkbox', {
          name: new RegExp(`^${escapeRegExp(title)}, \\d{1,2}/\\d{1,2}/\\d{4}, `),
        });
        await expect(checkboxWithDate, `Instance "${title}" is not shown with a date/time`).toBeVisible();
        await expect(checkboxWithDate, `Instance "${title}" checkbox is not selectable`).toBeEnabled();
      }
    });
  });

  // ── JIRA STORY: UEP-1020 (Done) — Multi-Level Event Registration (bulk selection) ──
  // Validation points covered in this scenario:
  //   1. Every available instance (not just a sample) can be selected
  //      without error.
  //   2. The "Register for N Events" continue button reflects the full
  //      selected count.
  //   3. The running total correctly sums every selected instance's fee.
  // ──────────────────────────────────────────────────────────────
  test('[MLVL-001] A large number of instances can be selected efficiently without errors or incorrect data', async ({ page }) => {
    test.setTimeout(90000);
    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_mlvl001@bu.edu') };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);

    await test.step('Open the Multi-Level registration form', async () => {
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
    });

    const allInstanceTitles = getSummitEventInstanceRows(EVENT_NAME).map((row) => row.Instance_Title__c);
    const expectedTotal = getSummitEventInstanceRows(EVENT_NAME).reduce((sum, row) => sum + Number(row.Event_Fee_Override__c), 0);

    await test.step('Select every available instance', async () => {
      expect(allInstanceTitles.length).toBeGreaterThan(1);
      await selectMultiLevelInstances(register, allInstanceTitles);

      const continueButton = page.getByRole('button', { name: `Register for ${allInstanceTitles.length} Events` });
      await expect(continueButton, 'Continue button never reflected all selected instances').toBeVisible({ timeout: 20000 });
    });

    await test.step('Verify the running total reflects every selected instance', async () => {
      const stepText = await page.locator('main').innerText();
      expect(stepText, `Running total does not reflect all ${allInstanceTitles.length} selected instances:\n${stepText}`).toContain(`$${expectedTotal.toFixed(2)}`);
    });
  });

  // ── JIRA STORY: UEP-1020 (Done) — Multi-Level Event Registration (overlap validation) ──
  // Validation points covered in this scenario:
  //   1. Selecting two time-overlapping instances should be blocked
  //      (the second selection should not stay checked).
  //   CONFIRMED FAILING (live bug, story-only) — both stay selected with no
  //   validation.
  // ──────────────────────────────────────────────────────────────
  //
  // [MLVL-002] KNOWN LIVE BUG, confirmed 2026-10-28 (UEP-SUMMIT-27) — selecting
  // two time-overlapping instances is allowed with no validation.
  test('[MLVL-002] Selecting overlapping instances is restricted/blocked', async ({ page }) => {
    test.fail(true, 'Org-side: no overlap restriction enforced when selecting two time-overlapping Multi-Level instances (QA-confirmed, UEP-1020)');
    await tag('known-issue');
    await label('knownIssue', 'MLVL-002: overlapping Multi-Level instances can both be selected with no validation');

    const FIRST_INSTANCE = 'Future Leaders Networking Session';
    const OVERLAPPING_INSTANCE = 'Innovation Panel Discussion';

    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);

    await test.step('Open the Multi-Level registration form', async () => {
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
    });

    await test.step('Select two time-overlapping instances and verify the overlap is blocked', async () => {
      await register.multiLevelInstanceCheckbox(FIRST_INSTANCE).check();
      await register.multiLevelInstanceCheckbox(OVERLAPPING_INSTANCE).check();

      await expect(
        register.multiLevelInstanceCheckbox(OVERLAPPING_INSTANCE),
        'Overlapping instance should have been blocked/unchecked, but the system allowed both to stay selected'
      ).not.toBeChecked();
    });
  });

  // ── JIRA STORY: UEP-1020 (Done) — Multi-Level Event Registration (per-instance records) ──
  // Validation points covered in this scenario:
  //   1. Selecting 2 instances, completing attendee info, and paying
  //      completes registration successfully.
  //   2. Exactly one "Registered" Summit_Events_Registration__c record is
  //      created per selected instance.
  // ──────────────────────────────────────────────────────────────
  test('[MLVL-004] A correct registration record is created per selected instance', async ({ page }) => {
    const SELECTED_INSTANCES = ['Future Leaders Networking Session', 'Executive Leadership Workshop'];
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_mlvl004@bu.edu') };

    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(EVENT_NAME);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    const { exists: accountExistedBefore } = await checkPersonAccountExists(registerData);

    await test.step('Select 2 instances and complete registrant info', async () => {
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
      await selectMultiLevelInstances(register, SELECTED_INSTANCES);
      await completeMultiLevelYourInformationStep(register, registerData);
    });

    await test.step('Pay and complete registration', async () => {
      await register.nextButton.click();
      await register.paymentDue.waitFor({ state: 'visible', timeout: 20000 });
      await register.cardNumber.fill('4242424242424242');
      await register.expiryDate.fill('12/30');
      await register.cvc.fill('423');
      if (await register.postalCode.isVisible().catch(() => false)) {
        await register.postalCode.fill('02215');
      }
      await clickPayButtonWithRetry(page, register);
      await handleAlreadyRegisteredError(page, register, registerData);
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
    });

    const recordsOk = await verifyMultiLevelRegistrationRecords(registerData, SELECTED_INSTANCES.length);
    expect(recordsOk, `Expected one "Registered" record per selected instance (${SELECTED_INSTANCES.length})`).toBe(true);

    if (!accountExistedBefore) {
      const match = await findMatchingPersonAccount(registerData);
      if (match?.accountId) {
        await deletePersonAccountById(match.accountId, `MLVL-004 (${registerData.Email})`);
      }
    }
  });

  // ── JIRA STORY: UEP-1005 (Done) — Fee Breakdown Instance Naming (ported from old Regression folder) ──
  // Validation points covered in this scenario:
  //   1. The Billing/Review fee breakdown should name which event/instance
  //      each fee line belongs to when multiple instances are selected.
  //   CONFIRMED FAILING (live bug, story-only) — shows a generic "Event Fee
  //   — <Registrant Name>" line per instance, with no instance name.
  // ──────────────────────────────────────────────────────────────
  //
  // [UEP-SUMMIT-64] Not one of the 119 tracked New Regression cases — ported
  // from tests/summitEvents/Regression/ so this confirmed live bug lives
  // alongside the rest of the Multi-Level coverage instead of only in the old
  // folder. KNOWN ISSUE, confirmed live 2026-10-28 (original file still kept
  // as-is, same pattern already used for MLVL-002/UEP-SUMMIT-27).
  test('[UEP-SUMMIT-64] Verify fee breakdown identifies which event each fee belongs to', async ({ page }) => {
    // The Billing step's "Payment Due" breakdown (and the Review step after
    // it) shows a generic "Event Fee — <Registrant Name>" line per selected
    // instance, with no instance name to tell them apart — e.g. selecting the
    // two instances below renders "Event Fee — Priya Nair $100.00" and "Event
    // Fee — Priya Nair $200.00" back to back. Matches the QA sheet's own
    // finding ("event names are not specified in the fee breakdown section",
    // UEP-1005). Note the Tickets step (one step earlier) DOES group fees
    // under each instance's own name heading correctly — this is specifically
    // a Billing/Review-step regression. Remove test.fail() once fixed.
    test.fail(true, 'Org-side: Billing/Review fee breakdown omits the instance name per line (QA-confirmed, UEP-1005)');
    await tag('known-issue');
    await label('knownIssue', 'UEP-SUMMIT-64: Billing step fee breakdown does not name which event each fee is for');

    const SELECTED_INSTANCES = ['Future Leaders Networking Session', 'Executive Leadership Workshop'];
    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_summit64@bu.edu') };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openMultiLevelRegistrationForm(page, register);

    await selectMultiLevelInstances(register, SELECTED_INSTANCES);
    await completeMultiLevelYourInformationStep(register, registerData);

    // Tickets step: Next -> Billing.
    await register.nextButton.click();
    await register.paymentDue.waitFor({ state: 'visible', timeout: 20000 });

    const billingText = await page.locator('main').innerText();
    for (const instanceTitle of SELECTED_INSTANCES) {
      expect(
        billingText,
        `Billing step's fee breakdown does not mention "${instanceTitle}" anywhere:\n${billingText}`
      ).toContain(instanceTitle);
    }
  });

  // ── JIRA STORY: UEP-1004 (Done) — Instance Date/Time Consistency Across Steps (ported from old Regression folder) ──
  // Validation points covered in this scenario:
  //   1. The event name persists in the breadcrumb navigation across steps
  //      (step 1 and Tickets) — PASSES.
  //   2. The instance date/time shown on step 1's checkbox should repeat on
  //      the Tickets/Billing steps — CONFIRMED FAILING (live bug,
  //      story-only); only the instance name survives, not the date/time.
  // ──────────────────────────────────────────────────────────────
  //
  // [UEP-SUMMIT-87] Same ported-bug rationale as UEP-SUMMIT-64 above.
  // KNOWN ISSUE, confirmed live 2026-10-28.
  test('[UEP-SUMMIT-87] Verify event date/time stay visible on every registration step', async ({ page }) => {
    const SELECTED_INSTANCE = 'Future Leaders Networking Session';
    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_summit87@bu.edu') };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openMultiLevelRegistrationForm(page, register);

    // The event name persists in the "Event breadcrumb" navigation on every
    // step (confirmed live 2026-10-28) — that part is correct, assert it
    // normally (not a known issue).
    const breadcrumb = page.getByRole('navigation', { name: 'Event breadcrumb' });
    await expect(breadcrumb, 'Event name missing from breadcrumb on step 1 (Your Information)').toContainText(EVENT_NAME);

    // Pull the real rendered date straight from the instance checkbox's own
    // text — avoids hand-computing the UI's date format and ties the
    // assertion to backend truth, same spirit as verifyEventAvailabilityAndDate.
    const checkboxText = await register.multiLevelInstanceCheckbox(SELECTED_INSTANCE).innerText();
    const dateMatch = checkboxText.match(/\d{1,2}\/\d{1,2}\/\d{4}/);
    expect(dateMatch, `Could not find a date in instance checkbox text: "${checkboxText}"`).toBeTruthy();
    const displayedDate = dateMatch![0];

    await selectMultiLevelInstances(register, [SELECTED_INSTANCE]);
    await completeMultiLevelYourInformationStep(register, registerData);

    // Tickets step.
    await expect(breadcrumb, 'Event name missing from breadcrumb on Tickets step').toContainText(EVENT_NAME);

    // KNOWN ISSUE: the instance's date/time, shown clearly on step 1's own
    // instance checkbox, is not repeated anywhere on the Tickets step (or
    // Billing after it) — only the instance NAME survives (as a heading), the
    // date/time does not. Matches the QA sheet's finding for this ticket
    // ("Event Details are not displayed as expected during the process of
    // Registration", UEP-1004). Remove test.fail() once the Tickets/Billing
    // steps repeat the instance date/time.
    test.fail(true, 'Org-side: instance date/time shown on step 1 is not repeated on the Tickets/Billing steps (QA-confirmed, UEP-1004)');
    await tag('known-issue');
    await label('knownIssue', 'UEP-SUMMIT-87: instance date/time not shown consistently across registration steps');

    const ticketsText = await page.locator('main').innerText();
    expect(
      ticketsText,
      `Tickets step does not show the instance date (${displayedDate}) that was shown on step 1:\n${ticketsText}`
    ).toContain(displayedDate);
  });

});
