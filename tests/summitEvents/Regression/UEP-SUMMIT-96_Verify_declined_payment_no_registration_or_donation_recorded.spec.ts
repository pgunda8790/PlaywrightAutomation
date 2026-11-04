import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  openRegistrationForm,
  completeYourInformationStep,
  passTicketsStep,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  verifyNoPaymentCreatedOnFailedPayment,
  getSummitRegistrationRows,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const baseRegisterData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'PaidAndDonationEvent')!;
const registerData = { ...baseRegisterData, Email: makeUniqueEmail(baseRegisterData.Email) };

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-96] Verify a declined Stripe payment leaves neither a registration nor a donation recorded', async ({ page }) => {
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

    await test.step('Select a donation amount', async () => {
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, registerData);
    });

    // Same Stripe always-declined test card and Continue-to-Review handling
    // as summit_8_DeclinedPayment.spec.ts.
    await test.step('Submit Stripe test decline card 4000000000000002', async () => {
      await expect(register.paymentStep).toBeVisible();
      await page.mouse.wheel(0, 300);
      await register.cardNumber.scrollIntoViewIfNeeded();
      await register.cardNumber.click();
      await register.cardNumber.fill('4000 0000 0000 0002');
      await register.expiryDate.fill('12/30');
      await register.cvc.fill('123');

      const continueToReview = page.locator("//button[normalize-space()='Continue to Review']");
      if (await continueToReview.isVisible().catch(() => false)) {
        await continueToReview.click();
        await page.waitForTimeout(1000);
      }
      await expect(register.payButton, 'Pay button never became enabled').toBeEnabled({ timeout: 15000 });

      if (await register.billingCountry.isVisible().catch(() => false)) {
        await register.billingCountry.selectOption({ label: 'United States' });
        await register.postalCode.fill('02215');
      }

      await register.payButton.click();
      const declinedErrorShown = await register.paymentDeclinedError
        .waitFor({ state: 'visible', timeout: 30000 })
        .then(() => true)
        .catch(() => false);
      if (!declinedErrorShown) {
        await page.waitForTimeout(5000);
        await register.payButton.click();
      }
      await expect(register.paymentDeclinedError, 'A clear decline error must be shown to the user').toBeVisible({ timeout: 30000 });
      await expect(register.eventConfirmationMessage).not.toBeVisible();
    });

    await test.step('Verify no registration and no payment/donation record was created', async () => {
      // Donation amount is carried on the same Fee/Payment record the
      // registration flow never gets to create on a decline — this check
      // (no Status__c "Registered", no Summit_Events_Payment__c) covers both.
      const noPaymentCreated = await verifyNoPaymentCreatedOnFailedPayment(registerData);
      expect(noPaymentCreated, 'No Payment record (and therefore no donation) should exist for a declined payment').toBe(true);
    });

  });

});
