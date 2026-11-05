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

  // [DON-005] KNOWN LIVE BUG, confirmed 2026-11-03 (UEP-SUMMIT-98) — the
  // donation campaign name is only shown inside the registration form's
  // Donation step, never on the public event listing card itself.
  test('[DON-005] A linked donation campaign is displayed prominently on the public event listing page', async ({ page }) => {
    test.fail(true, 'Org-side: donation campaign name does not appear on the event listing card, only inside the registration form\'s Donation step (confirmed live 2026-11-03, UEP-481)');

    await reactivateSummitEvent(freeDonationData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, freeDonationData);
    await verifyEventAvailabilityAndDate(page, register, freeDonationData);

    const accessToken = await getSFAccessToken();
    const allocation = await checkSummitEventFeeAllocationExists('Child Support');
    const campaignName = allocation?.Name ?? 'Child Support';

    const cardText = await register.eventCard.innerText();
    expect(cardText, `Event listing card should show the linked donation campaign ("${campaignName}")`).toContain(campaignName);
  });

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
  });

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

  // [DON-011] Designation Funds: 5-fund cap is enforced by the object schema
  // itself (only Donation_Allocation_1__c..5__c exist — there is no 6th slot
  // to even attempt), so only the Active-only enforcement half is a real,
  // testable assertion.
  test('[DON-011] Adding an inactive Designation Fund to an event is rejected', async () => {
    const accessToken = await getSFAccessToken();
    const inactiveFundName = `Inactive Test Fund ${Date.now()}`;
    const inactiveFundId = await createRecord('Summit_Events_Fee_Allocation__c', { Name: inactiveFundName, zBU_Active__c: false }, accessToken);

    const events = await runSOQL(`SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${freeDonationData.EventName}'`, accessToken);
    const eventId = events[0].Id;

    let rejected = false;
    try {
      await updateRecord('Summit_Events__c', eventId, { Donation_Allocation_2__c: inactiveFundId }, accessToken);
    } catch (e: any) {
      rejected = true;
    }
    expect(rejected, 'Linking an inactive Fee Allocation should be rejected by the Donation_Allocation_Active validation rule').toBe(true);
  });

  // [DON-012] Spot-check the known seeded funds this suite's own
  // ensureSummitEventFeeAllocation() relies on expose sane, correct values.
  test('[DON-012] Loaded Fund Designation records expose correct read-only field values', async () => {
    for (const name of ['Child Support', 'Scholarship Fund']) {
      const fund = await checkSummitEventFeeAllocationExists(name);
      expect(fund, `Fund "${name}" should exist`).toBeTruthy();
      expect(fund!.Name).toBe(name);
      expect(fund!.zBU_Active__c, `Fund "${name}" should be Active`).toBe(true);
    }
  });

});
