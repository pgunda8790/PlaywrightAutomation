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
  clickPayButtonWithRetry,
  getSummitRegistrationRows,
  makeUniqueEmail,
  openMultiLevelRegistrationForm,
  selectMultiLevelInstances,
  completeMultiLevelYourInformationStep,
  verifyMultiLevelRegistrationRecords,
  checkPersonAccountExists,
  findMatchingPersonAccount,
  deletePersonAccountById,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft, ensureSummitEventFeeAllocation, checkSummitEventFeeAllocationExists } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL, updateRecord, createRecord } from '../../../utils/apiHelper';

// Consolidates DON-001 .. DON-012. DON-002/004/005/006/007/008/009 reuse the
// exact proven flows from UEP-SUMMIT-41/85/98/39/38/69/40 respectively.
const testDataRows = getSummitRegistrationRows();
const freeDonationBase = testDataRows.find(row => row.Type?.trim() === 'FreeEventWithDonation')!;
const freeDonationData = { ...freeDonationBase, Email: makeUniqueEmail(freeDonationBase.Email) };

test.describe('Donation', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(freeDonationData?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(freeDonationData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // ── JIRA STORY: UEP-481 (Done) [DON-003] + UEP-1564 (Done) [DON-010] ──
  // Donation Allocation / Fund Designation configuration.
  // Validation points covered in this scenario:
  //   1. [DON-010] The event's Donation_Allocation_1__c is populated and the
  //      backing Summit_Events_Fee_Allocation__c record exists and is Active.
  //   2. [DON-003] Donation section fields (campaign/fund, suggested amount,
  //      "Other" custom option) are all presented during registration.
  // ──────────────────────────────────────────────────────────────
  //
  // [DON-003][DON-010] Donation section fields populate correctly and a Fee
  // Allocation record backs the event's donation configuration. A single
  // configured allocation rendering correctly (DON-010 — regression for a
  // past bug) is the same thing this asserts, so it's not duplicated.
  test('[DON-003][DON-010] Donation section fields populate correctly, a single configured Donation Allocation renders, and the backing Fee Allocation record exists', async ({ page }) => {
    await test.step('Verify the event is linked to an active Fee Allocation record', async () => {
      const accessToken = await getSFAccessToken();
      const events = await runSOQL(`SELECT Id, Donation_Allocation_1__c FROM Summit_Events__c WHERE Event_Name__c = '${freeDonationData.EventName}'`, accessToken);
      expect(events.length, `Event "${freeDonationData.EventName}" not found`).toBeGreaterThan(0);
      expect(events[0].Donation_Allocation_1__c, 'Donation_Allocation_1__c should be populated').toBeTruthy();

      const allocation = await checkSummitEventFeeAllocationExists('Child Support');
      expect(allocation, 'Backing Summit_Events_Fee_Allocation__c record should exist').toBeTruthy();
      expect(allocation!.zBU_Active__c, 'Backing Fee Allocation should be Active').toBe(true);
    });

    const register = new summitRegistrationPage(page, freeDonationData);

    await test.step('Open the registration page and fill in attendee details', async () => {
      await cancelExistingRegistrationIfPresent(freeDonationData);
      await reactivateSummitEvent(freeDonationData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, register, freeDonationData);
      await openRegistrationForm(page, register);

      await register.firstName.fill(String(freeDonationData.FirstName));
      await register.lastName.fill(String(freeDonationData.LastName));
      await register.email.fill(String(freeDonationData.Email));
      await completeYourInformationStep(register, freeDonationData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('Verify the donation section fields are presented', async () => {
      await expect(register.donationCommunity, 'Donation campaign/fund should be presented').toBeVisible();
      await expect(register.donationAmount, 'Suggested donation amount should be selectable').toBeVisible();
      await expect(register.otherDonation, 'Custom "Other" donation option should be available').toBeVisible();
    });
  });

  // ── JIRA STORY: UEP-481 (Done) — Donation Allocation on Summit Events ──
  // Validation points covered in this scenario:
  //   1. Changing the event's linked donation campaign (Donation_Allocation_1__c)
  //      is reflected on the registration page's donation section.
  //   2. The original campaign is restorable (round-trip verified via SOQL).
  // ──────────────────────────────────────────────────────────────
  //
  // [DON-001] Admin links/delinks/changes the donation campaign on an event via
  // the API (same mechanism ensureSummitEventFeeAllocation already uses), and
  // the change is reflected in the campaign/fund shown during registration.
  test('[DON-001] Admin can link, change, and delink a donation campaign on an event, reflected on the registration page', async ({ page }) => {
    const accessToken = await getSFAccessToken();
    const scholarshipId = await ensureSummitEventFeeAllocation('Scholarship Fund');
    const childSupportId = await ensureSummitEventFeeAllocation('Child Support');

    const events = await runSOQL(`SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${freeDonationData.EventName}'`, accessToken);
    const eventId = events[0].Id;

    await test.step('Change the linked campaign and verify it is reflected on the registration page', async () => {
      await updateRecord('Summit_Events__c', eventId, { Donation_Allocation_1__c: scholarshipId }, accessToken);

      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      const register = new summitRegistrationPage(page, freeDonationData);
      await verifyEventAvailabilityAndDate(page, register, freeDonationData);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(freeDonationData.FirstName));
      await register.lastName.fill(String(freeDonationData.LastName));
      await register.email.fill(String(freeDonationData.Email));
      await completeYourInformationStep(register, freeDonationData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      // With exactly 1 allocation, the fund name renders as plain text
      // content directly on the page (see donationFundLabel's own comment in
      // summitRegistrationPage.ts) rather than inside a readable combobox value.
      await expect(page.getByText('Scholarship Fund', { exact: true }), 'Updated campaign should be presented').toBeVisible();
    });

    await test.step('Restore the original campaign (cleanup)', async () => {
      await updateRecord('Summit_Events__c', eventId, { Donation_Allocation_1__c: childSupportId }, accessToken);
      const verify = await runSOQL(`SELECT Donation_Allocation_1__c FROM Summit_Events__c WHERE Id = '${eventId}'`, accessToken);
      expect(verify[0].Donation_Allocation_1__c).toBe(childSupportId);
    });
  });

  // ── JIRA STORY: UEP-1246 (Done) — Suggested Donation Amounts ──
  // Validation points covered in this scenario:
  //   1. The donation campaign/fund is presented before selecting an amount.
  //   2. Selecting a suggested amount shows it in the fee breakdown on
  //      Billing.
  //   3. Registration completes successfully with the donation attached.
  // ─────────────────────────────────────────────────────────
  test('[DON-004] A suggested donation amount tied to a campaign completes registration and shows in the fee breakdown', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(freeDonationData);
    await reactivateSummitEvent(freeDonationData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, freeDonationData);

    await test.step('Open the registration page and fill in attendee details', async () => {
      await verifyEventAvailabilityAndDate(page, register, freeDonationData);
      await openRegistrationForm(page, register);

      await register.firstName.fill(String(freeDonationData.FirstName));
      await register.lastName.fill(String(freeDonationData.LastName));
      await register.email.fill(String(freeDonationData.Email));
      await completeYourInformationStep(register, freeDonationData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('Verify the donation campaign is presented and select a suggested amount', async () => {
      await register.donationCommunity.click();
      await expect(register.donationFundLabel, 'A donation campaign/fund should be presented before selecting an amount').toBeVisible();
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, freeDonationData);
    });

    await test.step('Verify the selected donation shows in the fee breakdown and registration completes', async () => {
      await expect(register.paymentStep).toBeVisible();
      await expect(register.paymentoptionalDonation, 'Selected donation amount should appear in the fee breakdown').toBeVisible();

      await page.mouse.wheel(0, 300);
      await register.cardNumber.scrollIntoViewIfNeeded();
      await register.cardNumber.click();
      await register.cardNumber.fill(freeDonationData.cardNumber);
      await register.expiryDate.fill(freeDonationData.expiryDate);
      await register.cvc.fill(String(freeDonationData.cvc));
      await clickPayButtonWithRetry(page, register);

      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(freeDonationData), 'Registration verification failed').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-481 (Done) — Donation Allocation on Summit Events ──
  // Validation points covered in this scenario:
  //   1. The linked donation campaign name should display prominently on
  //      the public event listing card.
  //   CONFIRMED FAILING (live bug, story-only) — it only ever appears
  //   inside the registration form's own Donation step.
  // ──────────────────────────────────────────────────────────────
  //
  // [DON-005] KNOWN LIVE BUG, confirmed 2026-11-03 (UEP-SUMMIT-98) — the
  // donation campaign name is only shown inside the registration form's
  // Donation step, never on the public event listing card itself.
  test('[DON-005] A linked donation campaign is displayed prominently on the public event listing page', async ({ page }) => {
    test.fail(true, 'Org-side: donation campaign name does not appear on the event listing card, only inside the registration form\'s Donation step (confirmed live 2026-11-03, UEP-481)');

    let register!: summitRegistrationPage;

    await test.step('Open the public event listing', async () => {
      await reactivateSummitEvent(freeDonationData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      register = new summitRegistrationPage(page, freeDonationData);
      await verifyEventAvailabilityAndDate(page, register, freeDonationData);
    });

    await test.step('Known-broken: the linked donation campaign name should render on the listing card', async () => {
      const accessToken = await getSFAccessToken();
      const allocation = await checkSummitEventFeeAllocationExists('Child Support');
      const campaignName = allocation?.Name ?? 'Child Support';

      const cardText = await register.eventCard.innerText();
      expect(cardText, `Event listing card should show the linked donation campaign ("${campaignName}")`).toContain(campaignName);
    });
  });

  // ── JIRA STORY: UEP-1016 (Done) — Custom Donation Amount ──
  // Validation points covered in this scenario:
  //   1. Entering a custom "Other" donation amount updates the Billing fee
  //      breakdown in real time to match.
  //   2. Navigating Back retains the custom amount (selected state + input
  //      value) for further editing.
  // ─────────────────────────────────────────────────────────
  test('[DON-006] Donation step custom amount updates in real time', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(freeDonationData);
    await reactivateSummitEvent(freeDonationData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, freeDonationData);

    await test.step('Open the registration page and fill in attendee details', async () => {
      await verifyEventAvailabilityAndDate(page, register, freeDonationData);
      await openRegistrationForm(page, register);

      await register.firstName.fill(String(freeDonationData.FirstName));
      await register.lastName.fill(String(freeDonationData.LastName));
      await register.email.fill(String(freeDonationData.Email));
      await completeYourInformationStep(register, freeDonationData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('Enter a custom donation amount and proceed to payment', async () => {
      await expect(page.locator("//button[contains(@class,'se-btn se-donation-amt') and text()='$10']")).toBeVisible();
      await expect(register.otherDonation).toBeVisible();

      await register.otherDonation.click();
      await expect(register.customDonationInput).toBeVisible();
      await register.customDonationInput.fill('40');
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, freeDonationData);

      await expect(register.paymentStep).toBeVisible();
      await expect(register.paymentoptionalDonation).toHaveText(/^\$40(\.00)?$/);
    });

    await test.step('Go back and verify the custom amount is retained', async () => {
      await register.backButton.click();
      await expect(register.otherDonation).toHaveClass(/se-donation-amt_selected/);
      await expect(register.customDonationInput).toHaveValue('40');
    });
  });

  // Donation is optional — proven pattern (UEP-SUMMIT-38) overrides
  // donationFeeToAdd to '0' so donationAmount's locator (keyed to that exact
  // value) selects the $0 suggested-amount button; clicking "Other" and
  // leaving it empty is NOT equivalent (not proven — a live run showed it
  // blocks progress, consistent with Other being meant for a real custom
  // amount) so this doesn't attempt that variant.
  // ── JIRA STORY: UEP-1016 (Done) — Custom Donation Amount (donation is optional) ──
  // Validation points covered in this scenario:
  //   1. Selecting $0 as the donation amount still allows registration to
  //      proceed (donation is genuinely optional, not silently required).
  //   2. No donation line item appears on the Billing page when $0 was
  //      selected.
  // ──────────────────────────────────────────────────────────────
  test('[DON-007] Donation is optional — selecting $0 still completes registration with no donation on the Payment Page', async ({ page }) => {
    const base = testDataRows.find(row => row.Type?.trim() === 'PaidAndDonationEvent')!;
    const data = { ...base, Email: makeUniqueEmail(base.Email), donationFeeToAdd: '0' };
    await ensureSummitEventReady(data?.EventName);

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

    await test.step('Select $0 donation and verify no donation line item appears', async () => {
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);

      await expect(register.paymentStep).toBeVisible();
      await expect(register.paymentEventFee).toBeVisible();
      await expect(register.paymentoptionalDonation, 'No donation line item should appear when $0 was selected').not.toBeVisible();
    });

    await markSummitEventDraft(data?.EventName);
  });

  // ── JIRA STORY: UEP-1016 (Done) — Custom Donation Amount (large-value handling) ──
  // Validation points covered in this scenario:
  //   1. An unusually large custom donation amount ($999,999) is accepted
  //      without erroring out.
  //   2. Billing correctly displays the large amount (with thousands
  //      separator formatting) rather than truncating/overflowing.
  // ──────────────────────────────────────────────────────────────
  test('[DON-008] An unusually large custom donation amount is handled gracefully', async ({ page }) => {
    const base = testDataRows.find(row => row.Type?.trim() === 'FreeEventWithDonation')!;
    const data = { ...base, Email: makeUniqueEmail(base.Email) };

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

    await test.step('Enter an unusually large custom donation amount', async () => {
      await register.otherDonation.click();
      await register.customDonationInput.fill('999999');
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);
    });

    await test.step('Verify Billing handles the large amount gracefully', async () => {
      await expect(register.paymentStep, 'A large donation should still route through Billing, not error out').toBeVisible();
      await expect(register.paymentoptionalDonation).toHaveText(/^\$999,?999(\.00)?$/);
    });
  });

  // "FreeEvent" ("Free Event Automation") has donation configured — confirmed
  // live, a first attempt using it failed since the donation step actually
  // appeared. "PaidEventNoDonation" ("Paid Event No Donation Automation") is
  // the fixture with Display_Optional_Donation__c explicitly FALSE in the
  // "Summit Event Creation" sheet.
  // ── JIRA STORY: UEP-1016 (Done) — Custom Donation Amount (not-configured case) ──
  // Validation points covered in this scenario:
  //   1. For an event with Display_Optional_Donation__c = FALSE, the
  //      Donation step/section does not render at all during registration.
  // ──────────────────────────────────────────────────────────────
  test('[DON-009] Donation step is skipped automatically when donations are not configured for the event', async ({ page }) => {
    const noDonationData = testDataRows.find(row => row.Type?.trim() === 'PaidEventNoDonation')!;
    const data = { ...noDonationData, Email: makeUniqueEmail(noDonationData.Email) };
    await ensureSummitEventReady(data?.EventName);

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

    await test.step('Verify the Donation step is skipped', async () => {
      await expect(register.donationCommunity, 'Donation step should not appear for an event with no donation configured').not.toBeVisible();
      await handleAlreadyRegisteredError(page, register, data);
    });

    await markSummitEventDraft(data?.EventName);
  });

  // ── JIRA STORY: UEP-2108 (Done) — Designation Fund Active-Only Enforcement ──
  // Validation points covered in this scenario:
  //   1. Attempting to link an inactive (zBU_Active__c = false) Fee
  //      Allocation to an event's Donation_Allocation_N__c field is
  //      rejected by the validation rule.
  //   NOT covered: the 5-fund cap — enforced by the object schema itself
  //   (only 5 slots exist), not a separate assertable rule.
  // ──────────────────────────────────────────────────────────────
  //
  // [DON-011] Designation Funds: 5-fund cap is enforced by the object schema
  // itself (only Donation_Allocation_1__c..5__c exist — there is no 6th slot
  // to even attempt), so only the Active-only enforcement half is a real,
  // testable assertion.
  test('[DON-011] Adding an inactive Designation Fund to an event is rejected', async () => {
    const accessToken = await getSFAccessToken();
    let inactiveFundId!: string;
    let eventId!: string;

    await test.step('Create an inactive Fee Allocation fund', async () => {
      const inactiveFundName = `Inactive Test Fund ${Date.now()}`;
      inactiveFundId = await createRecord('Summit_Events_Fee_Allocation__c', { Name: inactiveFundName, zBU_Active__c: false }, accessToken);

      const events = await runSOQL(`SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${freeDonationData.EventName}'`, accessToken);
      eventId = events[0].Id;
    });

    await test.step('Linking the inactive fund to the event is rejected', async () => {
      let rejected = false;
      try {
        await updateRecord('Summit_Events__c', eventId, { Donation_Allocation_2__c: inactiveFundId }, accessToken);
      } catch (e: any) {
        rejected = true;
      }
      expect(rejected, 'Linking an inactive Fee Allocation should be rejected by the Donation_Allocation_Active validation rule').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-179 (Done) — Fund Designation Records ──
  // Validation points covered in this scenario:
  //   1. The known seeded funds ("Child Support", "Scholarship Fund") exist.
  //   2. Their Name and zBU_Active__c field values are correct (Active).
  // ──────────────────────────────────────────────────────────
  //
  // [DON-012] Spot-check the known seeded funds this suite's own
  // ensureSummitEventFeeAllocation() relies on expose sane, correct values.
  test('[DON-012] Loaded Fund Designation records expose correct read-only field values', async () => {
    for (const name of ['Child Support', 'Scholarship Fund']) {
      await test.step(`"${name}" fund exists and is Active`, async () => {
        const fund = await checkSummitEventFeeAllocationExists(name);
        expect(fund, `Fund "${name}" should exist`).toBeTruthy();
        expect(fund!.Name).toBe(name);
        expect(fund!.zBU_Active__c, `Fund "${name}" should be Active`).toBe(true);
      });
    }
  });

  // ── JIRA STORY: UEP-1556 (Done) — "Donation inputs not retained on Previous
  // button navigation" [Bug 2 ONLY: "Donation Amount Storage Is Unclear in
  // Multi-Level Events"] ──
  // Bug 1 of this same ticket (Previous-button retention) was already
  // consolidated into a different story, UEP-2447, covered elsewhere — not
  // duplicated here.
  // Validation points covered in this scenario:
  //   1. A Multi-Level registration still creates one Summit_Events_Registration__c
  //      PER selected instance (reuses verifyMultiLevelRegistrationRecords,
  //      the same mechanism MLVL-004 already relies on).
  //   2. Exactly ONE Summit_Events_Fee__c record across all of those
  //      per-instance registration rows carries Event_Fee_Type__c =
  //      'Optional Donation' — not zero (lost) and not duplicated/split
  //      across more than one instance's registration row (ambiguous) — and
  //      its Event_Fee__c amount matches exactly what was entered.
  // ──────────────────────────────────────────────────────────────
  //
  // [DON-013] Schema confirmed LIVE against ueptest 2026-12-08 (read-only
  // describe + SOQL, no record mutation involved in the confirmation itself):
  // Summit_Events_Fee__c has no separate Instance-level lookup — only
  // Event_Registration__c (-> a specific Summit_Events_Registration__c row),
  // Summit_Events__c (-> the parent Event), Event_Appointment_Type__c (->
  // Session), Event_Fee_Allocation__c (-> the donation Fund) and a picklist
  // Event_Fee_Type__c whose real values are Event / Event Additional /
  // Appointment / Appointment Additional / Optional Donation (confirmed via
  // live describe + a GROUP BY count against real org data, plus 5 sampled
  // real "Optional Donation" rows, each tied to exactly one
  // Event_Registration__c). That's exactly why "ambiguous" was a real,
  // meaningful question for a Multi-Level registration, which creates one
  // Registration row PER selected instance (see verifyMultiLevelRegistrationRecords's
  // own comment) — a donation could in principle land on any one of them, or
  // worse, get duplicated across more than one.
  //
  // No existing fixture combines Multi-Level + Donation: the one Multi-Level
  // fixture this suite has ("Multi-Level Event Automation") ships with
  // Display_Optional_Donation__c = FALSE in the "Summit Event Creation" sheet
  // (confirmed live 2026-12-08 by reading that row directly). Rather than
  // edit that shared xlsx (out of scope for this addition — the task's
  // other 6 agents may also depend on it staying unchanged), this test
  // toggles Display_Optional_Donation__c / Donation_Allocation_1__c on that
  // SAME fixture at runtime via the API — the exact pattern DON-001 already
  // uses to change a donation campaign — and reverts both in a `finally`
  // block so MLVL-001..004 (which assume Donation is off for this fixture)
  // aren't left broken by a stray enabled Donation step afterward.
  //
  // UNCONFIRMED, flagged honestly rather than assumed: whether the
  // registration wizard's Donation step actually renders inside the
  // Multi-Level flow (Your Information -> Tickets -> Donation -> Billing,
  // the same shared step component per completeMultiLevelYourInformationStep's
  // own comment) has never been exercised by any spec before this one — no
  // browser session was available to confirm it while writing this test. If
  // register.donationCommunity never appears live, that is a genuine finding
  // to report (possibly a real gap: Donation not wired into the Multi-Level
  // wizard at all), not a reason to soften this assertion into a conditional
  // skip.
  test('[DON-013] A donation made during a Multi-Level event registration lands on exactly one correct per-instance Event Fee record', async ({ page }) => {
    test.setTimeout(120000);
    const MULTI_LEVEL_EVENT_NAME = 'Multi-Level Event Automation';
    const SELECTED_INSTANCES = ['Future Leaders Networking Session', 'Executive Leadership Workshop'];
    const DONATION_AMOUNT = '25';
    const registerData = {
      EventName: MULTI_LEVEL_EVENT_NAME,
      FirstName: 'Dana',
      LastName: 'Orsini',
      Email: makeUniqueEmail('danaorsini_don013@bu.edu'),
    };

    const accessToken = await getSFAccessToken();
    let eventId: string | null = null;

    await test.step('Ensure the Multi-Level fixture exists, then enable Donation on it at runtime (API)', async () => {
      eventId = await ensureSummitEventReady(MULTI_LEVEL_EVENT_NAME);
      expect(eventId, `ensureSummitEventReady returned no Id for "${MULTI_LEVEL_EVENT_NAME}"`).toBeTruthy();

      const fundId = await ensureSummitEventFeeAllocation('Child Support');
      // Order matters: ensureSummitEventReady (above) reconciles
      // Display_Optional_Donation__c back to the xlsx row's FALSE if it had
      // drifted — so this toggle must run AFTER it, not before.
      await updateRecord('Summit_Events__c', eventId!, {
        Display_Optional_Donation__c: true,
        Donation_Allocation_1__c: fundId,
      }, accessToken);
    });

    try {
      await cancelExistingRegistrationIfPresent(registerData);
      await reactivateSummitEvent(MULTI_LEVEL_EVENT_NAME);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, registerData);
      const { exists: accountExistedBefore } = await checkPersonAccountExists(registerData);

      await test.step('Select 2 instances, complete registrant info, and provide a custom donation amount', async () => {
        await verifyEventAvailabilityAndDate(page, register, registerData);
        await openMultiLevelRegistrationForm(page, register);
        await selectMultiLevelInstances(register, SELECTED_INSTANCES);
        await completeMultiLevelYourInformationStep(register, registerData);

        // Tickets is the same shared step component on both the
        // single-instance and Multi-Level flows (see that function's own
        // comment) — passTicketsStep's "Next" click moves on to whatever is
        // configured next, which should now be Donation.
        await passTicketsStep(register);

        await expect(
          register.donationCommunity,
          'Donation step should be presented now that Display_Optional_Donation__c is enabled on this Multi-Level event'
        ).toBeVisible({ timeout: 15000 });

        await register.otherDonation.click();
        await expect(register.customDonationInput).toBeVisible();
        await register.customDonationInput.fill(DONATION_AMOUNT);
        await register.nextButton.click();
        await handleAlreadyRegisteredError(page, register, registerData);
      });

      await test.step('Pay and complete registration', async () => {
        await expect(register.paymentStep).toBeVisible({ timeout: 15000 });
        await expect(
          register.paymentoptionalDonation,
          'Selected donation amount should appear in the fee breakdown'
        ).toHaveText(new RegExp(`^\\$${DONATION_AMOUNT}(\\.00)?$`));

        await page.mouse.wheel(0, 300);
        await register.cardNumber.scrollIntoViewIfNeeded();
        await register.cardNumber.click();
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

      await test.step('Verify exactly one correct, unambiguous Optional Donation Event Fee record was created', async () => {
        const recordsOk = await verifyMultiLevelRegistrationRecords(registerData, SELECTED_INSTANCES.length);
        expect(recordsOk, `Expected one "Registered" record per selected instance (${SELECTED_INSTANCES.length})`).toBe(true);

        const email = registerData.Email.trim().toLowerCase();
        const registrations = await runSOQL(
          `SELECT Id FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${email}' AND Status__c = 'Registered'`,
          accessToken
        );
        expect(registrations.length).toBe(SELECTED_INSTANCES.length);
        const registrationIds = registrations.map((r: any) => `'${r.Id}'`).join(',');

        const donationFees = await runSOQL(
          `SELECT Id, Event_Registration__c, Event_Fee__c FROM Summit_Events_Fee__c
           WHERE Event_Registration__c IN (${registrationIds}) AND Event_Fee_Type__c = 'Optional Donation'`,
          accessToken
        );

        expect(
          donationFees.length,
          `Expected exactly 1 "Optional Donation" Event Fee record across the ${SELECTED_INSTANCES.length} per-instance registrations, found ${donationFees.length}`
        ).toBe(1);
        expect(
          Number(donationFees[0].Event_Fee__c),
          'Donation Event Fee amount should match exactly what was entered'
        ).toBe(Number(DONATION_AMOUNT));

        // The core of Bug 2: the donation must resolve to exactly one of the
        // per-instance registration records, not be spread/duplicated across
        // more than one — "ambiguous" is exactly what this would catch.
        const distinctRegistrationsWithDonation = new Set(donationFees.map((f: any) => f.Event_Registration__c));
        expect(
          distinctRegistrationsWithDonation.size,
          'Donation should land on exactly one specific per-instance registration record, not an ambiguous/duplicated set'
        ).toBe(1);
      });

      if (!accountExistedBefore) {
        const match = await findMatchingPersonAccount(registerData);
        if (match?.accountId) {
          await deletePersonAccountById(match.accountId, `DON-013 (${registerData.Email})`);
        }
      }
    } finally {
      // Revert the runtime toggle regardless of pass/fail above — MLVL-001..004
      // (and anything else reusing this shared fixture) assume
      // Display_Optional_Donation__c is FALSE, matching the "Summit Event
      // Creation" sheet's own row for it.
      if (eventId) {
        await updateRecord('Summit_Events__c', eventId, {
          Display_Optional_Donation__c: false,
          Donation_Allocation_1__c: null,
        }, accessToken);
      }
    }
  });

});
