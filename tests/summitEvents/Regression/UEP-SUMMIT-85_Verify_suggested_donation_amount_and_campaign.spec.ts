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
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEventWithDonation')!;

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // Scoped to what's UI-confirmed: a specific campaign is presented
  // (donationFundLabel), the selected amount shows in the fee breakdown
  // (paymentoptionalDonation), and registration completes successfully. The
  // sheet's further claim that "donation details are accurately stored... in
  // the Summit Event Registration record, attributed to the specified
  // campaign" is NOT checked here — there's no confirmed field anywhere in
  // this suite's SF helpers linking a Summit_Events_Fee__c record back to
  // which Donation_Allocation_N__c/Fee Allocation it was attributed to (only
  // the Event's own allocation lookup fields are confirmed); asserting on one
  // would mean guessing a field name.
  test('[UEP-SUMMIT-85] Verify a suggested donation amount tied to a campaign completes registration and shows in the fee breakdown', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(registerData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openRegistrationForm(page, register);

    await register.firstName.fill(String(registerData.FirstName));
    await register.lastName.fill(String(registerData.LastName));
    await register.email.fill(String(registerData.Email));
    await completeYourInformationStep(register, registerData);

    if (await register.ticketsStepActive.isVisible().catch(() => false)) {
      await passTicketsStep(register);
    }

    await test.step('Verify the donation campaign is presented and select a suggested amount', async () => {
      await register.donationCommunity.click();
      await expect(register.donationFundLabel, 'A donation campaign/fund should be presented before selecting an amount').toBeVisible();
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, registerData);
    });

    await test.step('Verify the selected donation shows in the fee breakdown', async () => {
      await expect(register.paymentStep).toBeVisible();
      await expect(register.paymentoptionalDonation, 'Selected donation amount should appear in the fee breakdown').toBeVisible();
    });

    await test.step('Complete payment and verify the registration completes successfully', async () => {
      await page.mouse.wheel(0, 300);
      await register.cardNumber.scrollIntoViewIfNeeded();
      await register.cardNumber.click();
      await register.cardNumber.fill(registerData.cardNumber);
      await register.expiryDate.fill(registerData.expiryDate);
      await register.cvc.fill(String(registerData.cvc));
      await clickPayButtonWithRetry(page, register);

      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      const isRegistered = await verifyRegistration(registerData);
      expect(isRegistered, 'Registration verification failed').toBe(true);
    });
  });

});
