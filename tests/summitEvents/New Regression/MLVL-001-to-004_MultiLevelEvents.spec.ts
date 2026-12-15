import { test, expect, Locator } from '@playwright/test';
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
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL, updateRecord, createRecord } from '../../../utils/apiHelper';

// Consolidates MLVL-001 .. MLVL-004, reusing the exact proven flows from
// UEP-SUMMIT-11/27/31/51.
const EVENT_NAME = 'Multi-Level Event Automation';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// [MLVL-007] The Confirmation page's own date rendering has never been
// asserted character-for-character anywhere in this suite (only the
// selection-step checkbox's "M/D/YYYY" format is confirmed, via MLVL-003
// above) — rather than guess one exact format, this checks for ANY of
// several plausible renderings of the same Instance_Start_Date__c (ISO
// "YYYY-MM-DD") value.
function dateFormatCandidates(isoDate: string): string[] {
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return [
    `${m}/${d}/${y}`,
    `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`,
    `${monthNames[m - 1]} ${d}, ${y}`,
    `${monthNames[m - 1].slice(0, 3)} ${d}, ${y}`,
  ];
}

// Same idea as dateFormatCandidates, for Instance_Start_Time__c — Salesforce
// Time fields always serialize as "HH:MM:SS.000Z" over the REST API
// regardless of the instance's own Instance_Time_Zone__c (the "Z" is NOT a
// real UTC conversion here, just the field type's fixed wire format) — this
// is the literal configured time, not necessarily what the UI displays if it
// applies its own timezone-label formatting on top.
function timeFormatCandidates(isoTime: string): string[] {
  const [hh, mm] = isoTime.split(':').map((n) => parseInt(n, 10));
  const period = hh >= 12 ? 'PM' : 'AM';
  const hour12 = hh % 12 === 0 ? 12 : hh % 12;
  return [
    `${hour12}:${String(mm).padStart(2, '0')} ${period}`,
    `${hour12}:${String(mm).padStart(2, '0')}${period}`,
    `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
  ];
}

function containsAny(haystack: string, candidates: string[]): boolean {
  return candidates.some((c) => haystack.includes(c));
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
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_summit64@bu.edu') };
    let register!: summitRegistrationPage;

    await test.step('Select both instances and complete the Your Information step', async () => {
      await reactivateSummitEvent(EVENT_NAME);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      register = new summitRegistrationPage(page, registerData);
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);

      await selectMultiLevelInstances(register, SELECTED_INSTANCES);
      await completeMultiLevelYourInformationStep(register, registerData);
    });

    await test.step('Known-broken: Billing\'s fee breakdown should name which instance each fee line belongs to', async () => {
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
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_summit87@bu.edu') };
    let register!: summitRegistrationPage;
    let breadcrumb!: Locator;
    let displayedDate!: string;

    await test.step('Event name persists in the breadcrumb on step 1, and the instance\'s date/time is captured from its checkbox', async () => {
      await reactivateSummitEvent(EVENT_NAME);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      register = new summitRegistrationPage(page, registerData);
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);

      // The event name persists in the "Event breadcrumb" navigation on every
      // step (confirmed live 2026-10-28) — that part is correct, assert it
      // normally (not a known issue).
      breadcrumb = page.getByRole('navigation', { name: 'Event breadcrumb' });
      await expect(breadcrumb, 'Event name missing from breadcrumb on step 1 (Your Information)').toContainText(EVENT_NAME);

      // Pull the real rendered date straight from the instance checkbox's own
      // text — avoids hand-computing the UI's date format and ties the
      // assertion to backend truth, same spirit as verifyEventAvailabilityAndDate.
      const checkboxText = await register.multiLevelInstanceCheckbox(SELECTED_INSTANCE).innerText();
      const dateMatch = checkboxText.match(/\d{1,2}\/\d{1,2}\/\d{4}/);
      expect(dateMatch, `Could not find a date in instance checkbox text: "${checkboxText}"`).toBeTruthy();
      displayedDate = dateMatch![0];
    });

    await test.step('Event name still persists in the breadcrumb on the Tickets step', async () => {
      await selectMultiLevelInstances(register, [SELECTED_INSTANCE]);
      await completeMultiLevelYourInformationStep(register, registerData);

      await expect(breadcrumb, 'Event name missing from breadcrumb on Tickets step').toContainText(EVENT_NAME);
    });

    await test.step('Known-broken: the instance\'s date/time shown on step 1 should also repeat on the Tickets step', async () => {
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

  // ── JIRA STORY: UEP-1617 (Bug, PPV) — Issues with Multi-Level Event
  // Registration and Event Details Display (Bug 1: Registration Is Not
  // Available for Events with Past Instance Dates in the Current Month) ──
  // Validation points covered in this scenario:
  //   1. Regression baseline — a normal, unmodified (future-dated) instance
  //      is unaffected and still registers correctly.
  // ──────────────────────────────────────────────────────────────
  //
  // [MLVL-005] Only UEP-1617's own regression-baseline sub-case is built here
  // as a real assertion — see MLVL-006 immediately below for why its other 3
  // scenarios (past-dated instance + an "Allow registration during event"
  // toggle, and genuine at-capacity blocking) are skipped rather than guessed.
  // "Session 8" is used here (not Future Leaders/Executive Leadership/
  // Innovation Panel, which MLVL-001/002/004/UEP-SUMMIT-64/87 above already
  // drive) to keep this test's own registration independent of theirs.
  test('[MLVL-005] Regression: a normal, unmodified (future-dated) instance is unaffected — UEP-1617\'s own baseline', async ({ page }) => {
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_mlvl005@bu.edu') };
    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(EVENT_NAME);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    const { exists: accountExistedBefore } = await checkPersonAccountExists(registerData);

    await test.step('Select a normal, un-modified (future-dated) instance and complete registrant info', async () => {
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
      await selectMultiLevelInstances(register, ['Session 8']);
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
      await expect(
        register.eventConfirmationMessage,
        'A normal future-dated instance should be entirely unaffected by UEP-1617 — this is its own no-regression baseline'
      ).toBeVisible({ timeout: 15000 });
    });

    const recordsOk = await verifyMultiLevelRegistrationRecords(registerData, 1);
    expect(recordsOk, 'Expected exactly 1 "Registered" record for the selected instance').toBe(true);

    if (!accountExistedBefore) {
      const match = await findMatchingPersonAccount(registerData);
      if (match?.accountId) {
        await deletePersonAccountById(match.accountId, `MLVL-005 (${registerData.Email})`);
      }
    }
  });

  // ── JIRA STORY: UEP-1617 (Bug, PPV) — Issues with Multi-Level Event
  // Registration and Event Details Display (Bug 1: Registration Is Not
  // Available for Events with Past Instance Dates in the Current Month) ──
  //
  // [MLVL-006] Built for real 2026-12-08 against a DEDICATED fixture ("MLVL
  // Past Instance Automation" — see ensureMlvlPastInstanceFixture below),
  // never touching the shared EVENT_NAME/its instances used by every MLVL-00x
  // test above.
  //
  // LIVE FINDINGS (Tooling API — SummitEventsShared.isEventClosed, read via
  // ApexClass.Body on sptest):
  //   - The real "allow registration during event" field is
  //     Keep_Registration_Open_During_Event__c on Summit_Events__c (not on
  //     the Instance) — confirmed to exist via describe and to be genuinely
  //     read by Apex (not a decoy — unlike SESS-010's two capacity fields).
  //   - Registration availability is NOT driven by comparing "today" to
  //     Instance_Start_Date__c directly. It's driven by two FORMULA fields on
  //     Summit_Events_Instance__c:
  //       Registration_Close_Date__c =
  //         Instance_End_Date__c - ABS(Event__r.Close_Event_Days_Before__c)
  //       Registration_Close_Time__c =
  //         Event__r.Keep_Registration_Open_During_Event__c
  //           ? Instance_End_Time__c : Instance_Start_Time__c
  //     isEventClosed() (SummitEventsShared.cls) then closes registration once
  //     Registration_Close_Date__c < today, OR (== today AND
  //     Registration_Close_Time__c has already passed), OR
  //     Current_Available_Capacity__c <= 0, OR the Instance/Event status
  //     isn't Active.
  //   - This means Keep_Registration_Open_During_Event__c's ONLY real effect
  //     is shifting the close TIME later on its own close DATE — it can NEVER
  //     rescue an instance whose Registration_Close_Date__c has already fully
  //     passed. That is UEP-1617's actual, confirmed root cause: an admin who
  //     ticks "Keep Registration Open During Event" reasonably expects
  //     registration to stay open past the instance's own date, but the flag
  //     cannot do that — only Close_Event_Days_Before__c (relative to
  //     Instance_End_Date__c) controls whether the close DATE itself has
  //     passed.
  //   - A LITERAL past-dated Start_Date__c/Instance_Start_Date__c cannot be
  //     constructed via the API at all, in any Event_Status__c/Active_Status__c
  //     (confirmed live via direct create/update attempts): both fields carry
  //     a hard, unconditional validation rule ("Event Start Date cannot be
  //     prior to Today" / "Instance Start Date must fall between the parent
  //     event's Start Date and End Date") that evaluates on every save
  //     regardless of which field actually changed. Real production
  //     instances only ever end up "past-dated" by natural calendar decay
  //     (valid future date at creation, never re-saved since) — not
  //     reproducible synchronously inside a test run. MLVL-006a below instead
  //     reproduces the exact same underlying CLOSED state
  //     (Registration_Close_Date__c already before today) via
  //     Close_Event_Days_Before__c, with every stored date field still
  //     honestly >= today — a fully validation-rule-clean equivalent, not a
  //     workaround of the bug itself.
  //
  // MLVL-006b (live UI) note: at build time (2026-12-08), the live sptest
  // events listing was confirmed stuck indefinitely on its loading skeleton
  // for every event — reproduced identically against the pre-existing,
  // unmodified MLVL-003 test above (both chromium and firefox, 3 full
  // attempts) — a current sitewide outage, not something introduced by this
  // fixture or test. The exact rendered "blocked" state of a closed/full
  // Multi-Level instance checkbox (disabled vs omitted entirely, and any
  // accompanying message text) could therefore not be visually confirmed live
  // during this build. MLVL-006b's "blocked" assertion is written to accept
  // either valid outcome (present-but-disabled, or simply not offered) rather
  // than assert one specific rendering guessed without having seen it —
  // re-confirm/tighten once the site is verified healthy again.
  const MLVL_PAST_INSTANCE_FIXTURE_NAME = 'MLVL Past Instance Automation';

  // Dedicated, collision-proof fixture for UEP-1617 — created directly under
  // its own name (never reusing/renaming EVENT_NAME's own event or instances).
  // Idempotent (check-then-create/reconcile, same spirit as
  // ensureSummitEventReady/reconcileSummitEventInstanceFields elsewhere in
  // this suite) but, unlike those, every date-dependent field is
  // RE-ANCHORED TO TODAY on every single call — this fixture's whole purpose
  // is testing behavior relative to "today", so (unlike the file's other
  // long-lived fixtures) it can't be left static between runs. Call this at
  // the top of every test that uses the fixture, not just once in a setup
  // test — a run on a later date needs its instances' Instance_End_Date__c
  // (and therefore Registration_Close_Date__c) recomputed relative to THAT
  // day for the open/closed-by-date split to still hold.
  async function ensureMlvlPastInstanceFixture(): Promise<{
    eventId: string;
    openInstanceId: string;
    closedByDateInstanceId: string;
    zeroCapacityInstanceId: string;
    sameDayInstanceId: string;
  }> {
    const accessToken = await getSFAccessToken();
    const today = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const addDays = (d: Date, n: number) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };

    const existingEvents = await runSOQL(
      `SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${MLVL_PAST_INSTANCE_FIXTURE_NAME}'`,
      accessToken
    );

    // Start_Date__c/End_Date__c = today..today+30, Close_Event_Days_Before__c
    // = 5 (shared by every instance under this event — each instance's own
    // Instance_End_Date__c offset below is what actually differentiates
    // open/closed-by-date/same-day, not this value). Display_Optional_Donation__c/
    // Display_Guest_Registration__c are off — not this test's concern, and
    // keeps the fixture simple (no Fee Allocation wiring needed).
    const eventFields: Record<string, any> = {
      Name: MLVL_PAST_INSTANCE_FIXTURE_NAME,
      Event_Name__c: MLVL_PAST_INSTANCE_FIXTURE_NAME,
      Event_Status__c: 'Active',
      Event_Type__c: 'Visit',
      Template__c: 'GeneralSLDS',
      Location_Type__c: 'Online',
      zBU_Currency__c: 'USD',
      Multi_Level_Event__c: true,
      Multi_Level_Registration_URL__c: `${String(process.env.summitEventUrl).replace(/\/$/, '')}/events/multi-level-event-registration`,
      Filter_Category__c: 'Educational',
      Display_Optional_Donation__c: false,
      Display_Guest_Registration__c: false,
      Event_Fee__c: 0,
      Start_Date__c: fmt(today),
      End_Date__c: fmt(addDays(today, 30)),
      Close_Event_Days_Before__c: 5,
      Keep_Registration_Open_During_Event__c: false,
      Event_Full_Text__c: 'MLVL1617 SENTINEL: This event is closed for registration.',
    };

    let eventId: string = existingEvents[0]?.Id;
    if (!eventId) {
      eventId = await createRecord('Summit_Events__c', eventFields, accessToken);
      console.log(`✅ Created dedicated UEP-1617 fixture "${MLVL_PAST_INSTANCE_FIXTURE_NAME}" | Id: ${eventId}`);
    } else {
      await updateRecord('Summit_Events__c', eventId, eventFields, accessToken);
      console.log(`🔧 Reconciled dedicated UEP-1617 fixture "${MLVL_PAST_INSTANCE_FIXTURE_NAME}" (${eventId}) to today's date window.`);
    }

    // Instance_Time_Zone__c uses the zero-UTC-offset "Greenwich Mean Time
    // (GMT)" active picklist value specifically so isEventClosed()'s own
    // tz-shifted "dt"/"compareCloseTime" comparison needs no offset math to
    // reason about here — every other active Instance_Time_Zone__c value in
    // this org carries a non-zero offset. Instance_Start_Time__c/
    // Instance_End_Time__c are set to the very start/end of the day so the
    // "Same Day" instance's open/closed outcome below is decided purely by
    // Keep_Registration_Open_During_Event__c, never by what time of day this
    // test itself happens to run.
    const baseInstanceFields = {
      Active_Status__c: 'Active',
      Capacity_Control__c: 'Registrants plus Guests',
      Instance_Time_Zone__c: 'Greenwich Mean Time (GMT)',
      Instance_Start_Date__c: fmt(today),
      Instance_Start_Time__c: '00:00:01.000Z',
      Instance_End_Time__c: '23:59:00.000Z',
    };

    // Registration_Close_Date__c = Instance_End_Date__c - 5 (this event's
    // Close_Event_Days_Before__c):
    //   Open Instance:            end=today+15 -> close=today+10 (open)
    //   Closed By Date Instance:  end=today    -> close=today-5  (already past)
    //   Zero Capacity Instance:   end=today+15 -> close=today+10 (open by date,
    //                             but Capacity__c=0 closes it on capacity alone)
    //   Same Day Keep-Open Inst.: end=today+5  -> close=today    (the only one
    //                             where Registration_Close_TIME__c, and so
    //                             Keep_Registration_Open_During_Event__c, is
    //                             actually the deciding factor)
    const instanceSpecs: { key: 'openInstanceId' | 'closedByDateInstanceId' | 'zeroCapacityInstanceId' | 'sameDayInstanceId'; title: string; endDateOffset: number; capacity: number }[] = [
      { key: 'openInstanceId', title: 'Open Instance', endDateOffset: 15, capacity: 10 },
      { key: 'closedByDateInstanceId', title: 'Closed By Date Instance', endDateOffset: 0, capacity: 10 },
      { key: 'zeroCapacityInstanceId', title: 'Zero Capacity Instance', endDateOffset: 15, capacity: 0 },
      { key: 'sameDayInstanceId', title: 'Same Day Keep-Open Instance', endDateOffset: 5, capacity: 10 },
    ];

    const existingInstances = await runSOQL(
      `SELECT Id, Instance_Title__c FROM Summit_Events_Instance__c WHERE Event__c = '${eventId}'`,
      accessToken
    );

    const ids: Record<string, string> = {};
    for (const spec of instanceSpecs) {
      const fields = {
        ...baseInstanceFields,
        Instance_Title__c: spec.title,
        Instance_End_Date__c: fmt(addDays(today, spec.endDateOffset)),
        Capacity__c: spec.capacity,
      };
      const existing = existingInstances.find((r: any) => r.Instance_Title__c === spec.title);
      if (!existing) {
        ids[spec.key] = await createRecord('Summit_Events_Instance__c', { ...fields, Event__c: eventId }, accessToken);
        console.log(`✅ Created instance "${spec.title}" | Id: ${ids[spec.key]}`);
      } else {
        await updateRecord('Summit_Events_Instance__c', existing.Id, fields, accessToken);
        ids[spec.key] = existing.Id;
        console.log(`🔧 Reconciled instance "${spec.title}" (${existing.Id}) to today's date window.`);
      }
    }

    return {
      eventId,
      openInstanceId: ids.openInstanceId,
      closedByDateInstanceId: ids.closedByDateInstanceId,
      zeroCapacityInstanceId: ids.zeroCapacityInstanceId,
      sameDayInstanceId: ids.sameDayInstanceId,
    };
  }

  test.afterAll(async () => {
    await markSummitEventDraft(MLVL_PAST_INSTANCE_FIXTURE_NAME);
  });

  // [MLVL-006a] Entirely API/SOQL-grounded — independent of the live
  // registration UI (see MLVL-006b for that half) — so this is unaffected by
  // the current sptest outage noted above.
  test('[MLVL-006a] Registration_Close_Date__c/_Time__c and Open_Registration__c compute correctly, and Keep_Registration_Open_During_Event__c has its real, narrow, confirmed effect', async () => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();
    const fixture = await ensureMlvlPastInstanceFixture();

    const queryInstance = async (title: string) => {
      const [row] = await runSOQL(
        `SELECT Instance_Title__c, Registration_Close_Date__c, Registration_Close_Time__c, Open_Registration__c, Current_Available_Capacity__c
         FROM Summit_Events_Instance__c WHERE Event__c = '${fixture.eventId}' AND Instance_Title__c = '${title}'`,
        accessToken
      );
      return row;
    };

    await test.step('Open Instance: genuinely has room and an un-passed close date -> Open_Registration__c is true', async () => {
      const row = await queryInstance('Open Instance');
      expect(Number(row.Current_Available_Capacity__c)).toBeGreaterThan(0);
      expect(row.Open_Registration__c).toBe(true);
    });

    await test.step('Zero Capacity Instance: genuinely at capacity (Capacity__c = 0) -> Open_Registration__c is not true, independent of its own date window being open', async () => {
      const row = await queryInstance('Zero Capacity Instance');
      expect(Number(row.Current_Available_Capacity__c)).toBeLessThanOrEqual(0);
      expect(row.Open_Registration__c).not.toBe(true);
    });

    await test.step('Closed By Date Instance — UEP-1617\'s real root cause: Registration_Close_Date__c (Instance_End_Date__c minus Close_Event_Days_Before__c) already precedes today, closing registration even though every stored date field on the record is honestly >= today', async () => {
      const row = await queryInstance('Closed By Date Instance');
      const todayStr = new Date().toISOString().slice(0, 10);
      expect(row.Registration_Close_Date__c < todayStr, `Expected Registration_Close_Date__c (${row.Registration_Close_Date__c}) to already precede today (${todayStr})`).toBe(true);
      expect(row.Open_Registration__c).not.toBe(true);
    });

    await test.step('Same Day Instance with Keep_Registration_Open_During_Event__c = FALSE: Registration_Close_Time__c resolves to Instance_Start_Time__c (the early-close branch)', async () => {
      await updateRecord('Summit_Events__c', fixture.eventId, { Keep_Registration_Open_During_Event__c: false }, accessToken);
      const row = await queryInstance('Same Day Keep-Open Instance');
      expect(row.Registration_Close_Time__c).toBe('00:00:01.000Z');
    });

    await test.step('Flipping Keep_Registration_Open_During_Event__c to TRUE shifts Registration_Close_Time__c to Instance_End_Time__c — but never moves Registration_Close_Date__c itself, so it can never reopen an instance whose close DATE has already fully passed (UEP-1617\'s actual, confirmed bug)', async () => {
      await updateRecord('Summit_Events__c', fixture.eventId, { Keep_Registration_Open_During_Event__c: true }, accessToken);

      const sameDayRow = await queryInstance('Same Day Keep-Open Instance');
      expect(sameDayRow.Registration_Close_Time__c, 'Keep_Registration_Open_During_Event__c=true should shift the close TIME to Instance_End_Time__c').toBe('23:59:00.000Z');

      const closedByDateRow = await queryInstance('Closed By Date Instance');
      expect(
        closedByDateRow.Open_Registration__c,
        'Keep_Registration_Open_During_Event__c=true does not reopen an instance whose Registration_Close_Date__c has already passed — confirmed live, this is the real UEP-1617 bug'
      ).not.toBe(true);

      // Revert — keep the fixture's steady state matching this function's own default.
      await updateRecord('Summit_Events__c', fixture.eventId, { Keep_Registration_Open_During_Event__c: false }, accessToken);
    });
  });

  // [MLVL-006b] Live-UI half — see this test block's own header comment above
  // for the confirmed, reproducible sptest outage that blocked visually
  // confirming the exact "blocked" rendering during this build.
  test('[MLVL-006b] Registration completes when genuinely open, and is blocked when genuinely at capacity', async ({ page }) => {
    test.setTimeout(90000);
    const fixture = await ensureMlvlPastInstanceFixture();
    void fixture;

    await test.step('Genuinely-open instance: registration completes normally', async () => {
      const registerData = { EventName: MLVL_PAST_INSTANCE_FIXTURE_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_mlvl006b@bu.edu') };
      await cancelExistingRegistrationIfPresent(registerData);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, registerData);
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
      await selectMultiLevelInstances(register, ['Open Instance']);
      await completeMultiLevelYourInformationStep(register, registerData);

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

      const recordsOk = await verifyMultiLevelRegistrationRecords(registerData, 1);
      expect(recordsOk, 'Expected exactly 1 "Registered" record for the Open Instance').toBe(true);
    });

    await test.step('Genuinely-at-capacity instance (Capacity__c = 0): not selectable, and if it renders at all, not checkable', async () => {
      const registerData = { EventName: MLVL_PAST_INSTANCE_FIXTURE_NAME };
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, registerData);
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);

      const zeroCapCheckbox = register.multiLevelInstanceCheckbox('Zero Capacity Instance').first();
      const isPresent = await zeroCapCheckbox.isVisible().catch(() => false);
      if (isPresent) {
        await expect(zeroCapCheckbox, 'A genuinely at-capacity instance should not be checkable').not.toBeEnabled();
      } else {
        console.log('[MLVL-006b] "Zero Capacity Instance" checkbox was not offered at all on the select-events step — a closed/full instance being omitted entirely (rather than shown disabled) is also a valid blocked outcome.');
      }

      const pageText = await page.locator('main').innerText().catch(() => '');
      if (!pageText.includes('MLVL1617 SENTINEL')) {
        console.log('[MLVL-006b] The configured Event_Full_Text__c sentinel text was not found on the select-events step — logged, not failed: this suite has never confirmed live which step/placement actually renders Event_Full_Text__c for a Multi-Level event.');
      }
    });
  });

  // ── JIRA STORY: UEP-2649 (Done) — Multi-Level Event Confirmation Page
  // Missing Date and Instance Location ──
  // Validation points covered in this scenario:
  //   1. Registering for exactly 1 instance still shows that instance's own
  //      date on the Confirmation page (not a blank "Date" line).
  //   2. Registering for 2+ instances shows each one's own name and date in
  //      the "Registered Events" list.
  //   3. An instance with its own Location override shows THAT location on
  //      Confirmation (UEP-2649's real, literal AC point — "Location is the
  //      event's, not the instance's" bug), not the parent event's.
  //   4. (Extension beyond UEP-2649's own literal AC text, which never
  //      mentions time — soft-checked, not a hard failure) — the instance's
  //      own start TIME also renders somewhere on Confirmation.
  // ──────────────────────────────────────────────────────────────
  //
  // [MLVL-007] UEP-2649 is "Done" — these confirm the fix, not a known bug.
  // "Session 4"/"Session 5"/"Session 6"/"Session 7" are used (not the 3
  // instances MLVL-001/002/004/UEP-SUMMIT-64/87 above already drive) to keep
  // this test's own registrations independent. Matched via raw Confirmation-
  // page text (page.locator('main').innerText()) rather than a specific
  // selector for the "Date"/"Location" line, which has never been confirmed
  // live anywhere in this suite — same technique UEP-SUMMIT-64/87 above
  // already use for this exact file's own Billing-step text checks.
  test('[MLVL-007] Confirmation page shows the correct instance date (1 instance), each instance\'s own name/date (2+ instances), and an instance\'s own Location override', async ({ page }) => {
    test.setTimeout(150000);
    const accessToken = await getSFAccessToken();
    const instanceRows = getSummitEventInstanceRows(EVENT_NAME);

    await test.step('[H] Registering for exactly 1 instance still shows that instance\'s own date (no blank Date line)', async () => {
      const row = instanceRows.find((r) => r.Instance_Title__c === 'Session 4')!;
      expect(row, 'Fixture row "Session 4" not found').toBeTruthy();

      const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_mlvl007a@bu.edu') };
      await cancelExistingRegistrationIfPresent(registerData);
      await reactivateSummitEvent(EVENT_NAME);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, registerData);
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
      await selectMultiLevelInstances(register, [row.Instance_Title__c]);
      await completeMultiLevelYourInformationStep(register, registerData);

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

      const [instance] = await runSOQL(`SELECT Instance_Start_Date__c FROM Summit_Events_Instance__c WHERE Event__c IN (SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${EVENT_NAME}') AND Instance_Title__c = '${row.Instance_Title__c}'`, accessToken);
      expect(instance?.Instance_Start_Date__c, `Could not find the live Instance_Start_Date__c for "${row.Instance_Title__c}"`).toBeTruthy();

      const confirmationText = await page.locator('main').innerText();
      expect(
        containsAny(confirmationText, dateFormatCandidates(instance.Instance_Start_Date__c)),
        `With exactly 1 instance selected, Confirmation should show "${row.Instance_Title__c}"'s own date (${instance.Instance_Start_Date__c}), not a blank Date line:\n${confirmationText}`
      ).toBe(true);
    });

    await test.step('[H] Registering for 2+ instances shows each one\'s own name and date in the list', async () => {
      const selected = ['Session 5', 'Session 6'];
      const rows = selected.map((title) => instanceRows.find((r) => r.Instance_Title__c === title)!);
      expect(rows.every(Boolean), 'Fixture rows "Session 5"/"Session 6" not found').toBe(true);

      const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_mlvl007b@bu.edu') };
      await cancelExistingRegistrationIfPresent(registerData);
      await reactivateSummitEvent(EVENT_NAME);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, registerData);
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
      await selectMultiLevelInstances(register, selected);
      await completeMultiLevelYourInformationStep(register, registerData);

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

      const liveInstances = await runSOQL(
        `SELECT Instance_Title__c, Instance_Start_Date__c, Instance_Start_Time__c
         FROM Summit_Events_Instance__c
         WHERE Event__c IN (SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${EVENT_NAME}')
           AND Instance_Title__c IN ('Session 5', 'Session 6')`,
        accessToken
      );
      expect(liveInstances.length).toBe(2);

      const confirmationText = await page.locator('main').innerText();
      for (const title of selected) {
        expect(confirmationText, `Confirmation should list instance "${title}" by name`).toContain(title);
      }
      for (const live of liveInstances) {
        expect(
          containsAny(confirmationText, dateFormatCandidates(live.Instance_Start_Date__c)),
          `Confirmation should show "${live.Instance_Title__c}"'s own date (${live.Instance_Start_Date__c}):\n${confirmationText}`
        ).toBe(true);
      }

      // [Extension beyond UEP-2649's own literal AC — soft-checked, see this
      // test's own header comment] Confirms the instance's start TIME also
      // renders somewhere on Confirmation. Not asserted as a hard failure:
      // unlike the date/name/location checks above, this isn't actually
      // named anywhere in UEP-2649's real description, and a timezone-label
      // mismatch here would be a test-format gap, not necessarily a real
      // product one.
      const anyTimeShown = liveInstances.some((live: any) => containsAny(confirmationText, timeFormatCandidates(live.Instance_Start_Time__c)));
      if (!anyTimeShown) {
        console.warn(`⚠️ [MLVL-007] Instance start time not found on Confirmation in any checked format — not part of UEP-2649's own literal AC, logged rather than failed. Confirmation text:\n${confirmationText}`);
      }
    });

    await test.step('[H] An instance with its own Location override shows THAT location on Confirmation, not the event\'s', async () => {
      const row = instanceRows.find((r) => r.Instance_Title__c === 'Session 7')!;
      expect(row, 'Fixture row "Session 7" not found').toBeTruthy();

      const [liveInstance] = await runSOQL(
        `SELECT Id FROM Summit_Events_Instance__c WHERE Event__c IN (SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${EVENT_NAME}') AND Instance_Title__c = 'Session 7'`,
        accessToken
      );
      expect(liveInstance?.Id, 'Could not find the live "Session 7" instance to set a Location override on').toBeTruthy();

      const overrideLocation = 'MLVL-007 Instance Venue Override';
      await updateRecord('Summit_Events_Instance__c', liveInstance.Id, { Location_Title_Override__c: overrideLocation }, accessToken);

      try {
        const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_mlvl007c@bu.edu') };
        await cancelExistingRegistrationIfPresent(registerData);
        await reactivateSummitEvent(EVENT_NAME);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);
        await verifyEventAvailabilityAndDate(page, register, registerData);
        await openMultiLevelRegistrationForm(page, register);
        await selectMultiLevelInstances(register, [row.Instance_Title__c]);
        await completeMultiLevelYourInformationStep(register, registerData);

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

        const confirmationText = await page.locator('main').innerText();
        expect(
          confirmationText,
          `Confirmation should show "Session 7"'s own Location override ("${overrideLocation}"), not the parent event's location:\n${confirmationText}`
        ).toContain(overrideLocation);
      } finally {
        // Revert — "Multi-Level Event Automation" is a long-lived shared
        // fixture every other MLVL-00x test above also runs against.
        await updateRecord('Summit_Events_Instance__c', liveInstance.Id, { Location_Title_Override__c: null }, accessToken);
      }
    });
  });

});
