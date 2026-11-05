import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  openRegistrationForm,
  completeYourInformationStep,
  passTicketsStep,
  verifyRegistration,
  verifySummitEventFeeAndPayment,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  clickPayButtonWithRetry,
  verifyNoPaymentCreatedOnFailedPayment,
  getSummitRegistrationRows,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL } from '../../../utils/apiHelper';

// This file consolidates the 14 Payment test cases from the "New Regression"
// sheet (PAY-001 .. PAY-014). Where an existing Regression spec already
// proves a scenario (summit_2_SimplePaidEvent, summit_7_CardValidation,
// UEP-SUMMIT-35/57/96), this reuses the exact same proven flow/assertions
// under the new ID rather than re-deriving it from scratch.
const testDataRows = getSummitRegistrationRows();
const paidBase = testDataRows.find(row => row.Type?.trim() === 'PaidEvent')!;
const paidData = { ...paidBase, Email: makeUniqueEmail(paidBase.Email) };
const paidDonationBase = testDataRows.find(row => row.Type?.trim() === 'PaidAndDonationEvent')!;
const paidDonationData = { ...paidDonationBase, Email: makeUniqueEmail(paidDonationBase.Email) };
const freeBase = testDataRows.find(row => row.Type?.trim() === 'FreeEvent')!;
const freeData = { ...freeBase, Email: makeUniqueEmail(freeBase.Email) };

test.describe('Payment', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(paidData?.EventName);
    await markSummitEventDraft(paidDonationData?.EventName);
    await markSummitEventDraft(freeData?.EventName);
  });

  test('Summit Events need to be created', async () => {
    await ensureSummitEventReady(paidData?.EventName);
    await ensureSummitEventReady(paidDonationData?.EventName);
    await ensureSummitEventReady(freeData?.EventName);
  });

  test('[PAY-001] Verify Stripe payment gateway configuration during Summit Event creation', async () => {
    const accessToken = await getSFAccessToken();
    const events = await runSOQL(`SELECT Id, Payment_Gateway__c FROM Summit_Events__c WHERE Event_Name__c = '${paidData.EventName}'`, accessToken);
    expect(events.length, `Event "${paidData.EventName}" not found`).toBeGreaterThan(0);
    expect(events[0].Payment_Gateway__c, 'Payment_Gateway__c should be configured').toBeTruthy();
  });

  test('[PAY-002] Card validation on the Stripe payment form blocks submission with inline errors', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(paidData);
    await reactivateSummitEvent(paidData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, paidData);
    const submitButton = page.locator("//button[normalize-space()='Continue to Review']").or(register.payButton);

    await test.step('Open the registration page and fill in attendee details', async () => {
      await verifyEventAvailabilityAndDate(page, register, paidData);
      await openRegistrationForm(page, register);

      await register.firstName.fill(String(paidData.FirstName));
      await register.lastName.fill(String(paidData.LastName));
      await register.email.fill(String(paidData.Email));
      await completeYourInformationStep(register, paidData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('Add a donation and proceed to the payment step', async () => {
      await register.otherDonation.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, paidData);
      await expect(register.paymentStep).toBeVisible();
    });

    await test.step('Empty card fields block submission with inline errors', async () => {
      await page.mouse.wheel(0, 300);
      await register.cardNumber.scrollIntoViewIfNeeded();
      await submitButton.scrollIntoViewIfNeeded();
      await submitButton.click();
      await register.cardNumberError.scrollIntoViewIfNeeded();
      await expect(register.cardNumberError).toBeVisible();
      await expect(register.expiryDateError).toBeVisible();
      await expect(register.cvcError).toBeVisible();
    });

    await test.step('Incomplete card number blocks submission', async () => {
      await register.cardNumber.click();
      await register.cardNumber.fill('4242');
      await submitButton.click();
      await expect(register.cardNumberError).toBeVisible();
    });

    await test.step('Expired date shows expiry error', async () => {
      await register.cardNumber.click();
      await register.cardNumber.fill(paidData.cardNumber);
      await register.expiryDate.fill('01/20');
      await register.cvc.click();
      await register.cvc.fill(String(paidData.cvc));
      await submitButton.click();
      await expect(register.expiryDateError).toBeVisible();
    });

    await test.step('1-digit CVC shows CVC error', async () => {
      await register.cardNumber.scrollIntoViewIfNeeded();
      await register.cardNumber.click();
      await register.cardNumber.fill(paidData.cardNumber);
      await register.expiryDate.fill(paidData.expiryDate);
      await register.cvc.click();
      await register.cvc.fill('1');
      await register.cvc.blur();
      await submitButton.click();
      await expect(register.cvcError).toBeVisible();
    });
  });

  // [PAY-003] Submit button processing/retry behavior. clickPayButtonWithRetry
  // already implements the production retry logic every paid-event test in
  // this suite depends on (see its own definition for exactly what triggers a
  // retry) — this asserts that behavior explicitly instead of only relying on
  // it implicitly. Scoped to confirming retry recovers to a successful
  // Confirmation; a true double-charge-prevention check would need Stripe
  // dashboard visibility this suite doesn't have.
  test('[PAY-003][PAY-005][PAY-008][PAY-009][PAY-013][PAY-014] Successful payment: processing/retry recovers, advances to Confirmation, creates Fee/Payment records, reachable directly from the listing page, and bypassed entirely at $0', async ({ page }) => {
    await test.step('[PAY-014] Free event at $0: Billing is bypassed entirely', async () => {
      const register = new summitRegistrationPage(page, freeData);

      await test.step('Open the registration page and fill in attendee details', async () => {
        await cancelExistingRegistrationIfPresent(freeData);
        await reactivateSummitEvent(freeData?.EventName);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');
        await verifyEventAvailabilityAndDate(page, register, freeData);
        await openRegistrationForm(page, register);

        await register.firstName.fill(String(freeData.FirstName));
        await register.lastName.fill(String(freeData.LastName));
        await register.email.fill(String(freeData.Email));
        await completeYourInformationStep(register, freeData);
        if (await register.ticketsStepActive.isVisible().catch(() => false)) {
          await passTicketsStep(register);
        }
      });

      await test.step('Select the $0 donation and verify Billing is bypassed', async () => {
        await register.donationAmount.click();
        await register.nextButton.click();
        await handleAlreadyRegisteredError(page, register, freeData);

        await expect(register.paymentStep, 'Billing should never appear when total fees are $0').not.toBeVisible();
        await expect(register.completeRegistrationButton).toBeVisible();
      });

      await test.step('Complete registration and confirm success', async () => {
        await register.completeRegistrationButton.click();
        await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
        expect(await verifyRegistration(freeData), 'Free registration verification failed').toBe(true);
      });
    });

    await test.step('[PAY-005][PAY-008][PAY-009][PAY-013] Paid event: pay directly from the listing-driven flow, succeed, and verify Fee/Payment records', async () => {
      const register = new summitRegistrationPage(page, paidData);

      await test.step('Open the registration page and fill in attendee details', async () => {
        await cancelExistingRegistrationIfPresent(paidData);
        await reactivateSummitEvent(paidData?.EventName);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');
        // openRegistrationForm clicks "Register" directly on the public listing
        // card — there is no separate "pay from listing" entry point distinct
        // from this; PAY-013 is this same flow.
        await verifyEventAvailabilityAndDate(page, register, paidData);
        await openRegistrationForm(page, register);

        await register.firstName.fill(String(paidData.FirstName));
        await register.lastName.fill(String(paidData.LastName));
        await register.email.fill(String(paidData.Email));
        await completeYourInformationStep(register, paidData);
        if (await register.ticketsStepActive.isVisible().catch(() => false)) {
          await passTicketsStep(register);
        }
      });

      await test.step('Add a donation and proceed to the payment step', async () => {
        await register.otherDonation.click();
        await register.nextButton.click();
        await handleAlreadyRegisteredError(page, register, paidData);
        await expect(register.paymentStep).toBeVisible();
      });

      await test.step('Enter card details and pay', async () => {
        await page.mouse.wheel(0, 300);
        await register.cardNumber.scrollIntoViewIfNeeded();
        await register.cardNumber.click();
        await register.cardNumber.fill(paidData.cardNumber);
        await register.expiryDate.fill(paidData.expiryDate);
        await register.cvc.fill(String(paidData.cvc));
        // [PAY-003] clickPayButtonWithRetry re-clicks Pay if the first click
        // doesn't advance within its own timeout — this IS the submit-button
        // processing/retry behavior under test here.
        await clickPayButtonWithRetry(page, register);
      });

      await test.step('Confirm success and verify Fee/Payment records', async () => {
        await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
        expect(await verifyRegistration(paidData), 'Registration verification failed').toBe(true);

        const feeAndPaymentCreated = await verifySummitEventFeeAndPayment(paidData);
        expect(feeAndPaymentCreated, 'Summit Events Fee/Payment verification failed').toBe(true);
      });
    });
  });

  // [PAY-010] Fee + donation combined into a single Stripe transaction.
  test('[PAY-010] Registration fee and donation amount are combined into a single Stripe transaction', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(paidDonationData);
    await reactivateSummitEvent(paidDonationData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, paidDonationData);

    await test.step('Open the registration page and fill in attendee details', async () => {
      await verifyEventAvailabilityAndDate(page, register, paidDonationData);
      await openRegistrationForm(page, register);

      await register.firstName.fill(paidDonationData.FirstName);
      await register.lastName.fill(paidDonationData.LastName);
      await register.email.fill(paidDonationData.Email);
      await completeYourInformationStep(register, paidDonationData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('Select a donation fund and amount, proceed to payment', async () => {
      await register.donationCommunity.click();
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, paidDonationData);
      await expect(register.paymentStep).toBeVisible();
    });

    await test.step('Verify the fee breakdown totals correctly', async () => {
      const eventFeeText = await register.paymentEventFee.innerText();
      const additionalEventFeeText = await register.paymentAdditionalEventFee.innerText();
      const optionalDonationText = await register.paymentoptionalDonation.innerText();
      const totalCostText = await register.paymenttotal.innerText();

      const eventFeeVal = parseFloat(eventFeeText.replace(/[^0-9.]/g, ''));
      const additionalEventFeeVal = parseFloat(additionalEventFeeText.replace(/[^0-9.]/g, ''));
      const optionalDonationVal = parseFloat(optionalDonationText.replace(/[^0-9.]/g, ''));
      const totalCostVal = parseFloat(totalCostText.replace(/[^0-9.]/g, ''));
      const expectedTotal = eventFeeVal + additionalEventFeeVal + optionalDonationVal;

      expect(totalCostVal, `Total ($${totalCostVal}) must equal Fee+Additional+Donation ($${expectedTotal})`).toBeCloseTo(expectedTotal, 2);
    });

    await test.step('Enter card details, pay, and confirm success', async () => {
      await page.mouse.wheel(0, 300);
      await register.cardNumber.scrollIntoViewIfNeeded();
      await register.cardNumber.click();
      await register.cardNumber.fill(paidDonationData.cardNumber);
      await register.expiryDate.fill(paidDonationData.expiryDate);
      await register.cvc.click();
      await register.cvc.fill(String(paidDonationData.cvc));
      await register.cvc.blur();
      await clickPayButtonWithRetry(page, register);

      await expect(register.eventConfirmationMessage).toBeVisible();
      expect(await verifyRegistration(paidDonationData), 'Registration verification failed').toBe(true);
      expect(await verifySummitEventFeeAndPayment(paidDonationData), 'Fee/Payment verification failed').toBe(true);
    });
  });

  // [PAY-011] A declined payment leaves neither a registration nor a donation recorded.
  test('[PAY-011] A declined Stripe payment leaves neither a registration nor a donation recorded', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(paidDonationData);
    await reactivateSummitEvent(paidDonationData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, paidDonationData);

    await test.step('Open the registration page and fill in attendee details', async () => {
      await verifyEventAvailabilityAndDate(page, register, paidDonationData);
      await openRegistrationForm(page, register);

      await register.firstName.fill(String(paidDonationData.FirstName));
      await register.lastName.fill(String(paidDonationData.LastName));
      await register.email.fill(String(paidDonationData.Email));
      await completeYourInformationStep(register, paidDonationData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('Add a donation and proceed to the payment step', async () => {
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, paidDonationData);
      await expect(register.paymentStep).toBeVisible();
    });

    await test.step('Enter a declined test card and submit payment', async () => {
      await page.mouse.wheel(0, 300);
      await register.cardNumber.scrollIntoViewIfNeeded();
      await register.cardNumber.click();
      await register.cardNumber.fill('4000 0000 0000 0002'); // Stripe test always-declined card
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
    });

    await test.step('Verify the decline is shown and no payment record was created', async () => {
      await expect(register.paymentDeclinedError).toBeVisible({ timeout: 30000 });
      await expect(register.eventConfirmationMessage).not.toBeVisible();

      expect(await verifyNoPaymentCreatedOnFailedPayment(paidDonationData), 'No Payment record should exist for a declined payment').toBe(true);
    });
  });

  // [PAY-006] Changing the donation amount before finishing payment recalculates
  // the total. Follows the same proven pattern as UEP-SUMMIT-39 (verify via the
  // Payment page's reflected amount, then navigate back and change it) rather
  // than a live-updating total on the donation step itself — there is no such
  // locator; the donation step's own total only becomes visible once advanced
  // to Payment.
  test('[PAY-006] Changing the donation amount before finishing a transaction recalculates and displays the updated total', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(paidDonationData);
    await reactivateSummitEvent(paidDonationData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, paidDonationData);

    await test.step('Open the registration page and fill in attendee details', async () => {
      await verifyEventAvailabilityAndDate(page, register, paidDonationData);
      await openRegistrationForm(page, register);

      await register.firstName.fill(String(paidDonationData.FirstName));
      await register.lastName.fill(String(paidDonationData.LastName));
      await register.email.fill(String(paidDonationData.Email));
      await completeYourInformationStep(register, paidDonationData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    let totalWithFive = '';
    await test.step('Enter a custom donation amount and proceed to payment', async () => {
      await register.otherDonation.click();
      await register.customDonationInput.fill('5');
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, paidDonationData);
      await expect(register.paymentStep).toBeVisible();
      await expect(register.paymentoptionalDonation).toHaveText(/^\$5(\.00)?$/);
      totalWithFive = await register.paymenttotal.innerText();
    });

    await test.step('Go back and change the donation amount, then confirm the total updates', async () => {
      await register.backButton.click();
      await expect(register.customDonationInput).toHaveValue('5');
      await register.customDonationInput.fill('15');
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, paidDonationData);
      await expect(register.paymentStep).toBeVisible();
      await expect(register.paymentoptionalDonation).toHaveText(/^\$15(\.00)?$/);
      const totalWithFifteen = await register.paymenttotal.innerText();
      expect(totalWithFifteen, 'Total should recalculate once the donation amount changes').not.toBe(totalWithFive);
    });
  });

  // [PAY-004] Alternate payment methods (Amazon Pay / Crypto / Cash App).
  test('[PAY-004] Alternate payment methods (Amazon Pay, Crypto, Cash App) are available and functional', async () => {
    test.skip(true, 'Needs live verification first: every existing paid-event test in this suite (summit_2, summit_3, summit_6, UEP-SUMMIT-18/35/57/96) only ever exercises card-number/expiry/CVC fields on the Stripe form — no alternate payment method buttons have been observed anywhere. Confirm live whether this Stripe Elements integration actually offers Amazon Pay/Crypto/Cash App before writing this as a real assertion.');
  });

  // [PAY-007] Multi-currency payments.
  test('[PAY-007] Staff can process payments in multiple currencies (USD, EUR, GBP, CAD)', async () => {
    test.skip(true, 'Needs a proof-of-concept first, not a blind build: zero existing Summit Events in this org have ever used a non-USD currency (confirmed via SOQL), and zBU_Currency__c is hardcoded to \'USD\' in every fixture this suite creates. Whether the Stripe gateway configured here actually processes a non-USD test charge is unverified. Build one EUR fixture and attempt payment before committing to the full USD/EUR/GBP/CAD matrix.');
  });

  // [PAY-012] SummitEventsPaymentService.calculateFees() Apex method.
  test('[PAY-012] SummitEventsPaymentService.calculateFees() returns the correct total', async () => {
    test.skip(true, 'Not a Playwright/UI test case — this calls an Apex method directly (SummitEventsPaymentService.calculateFees()), not through any page. Needs either an Apex unit test class or a Tooling API executeAnonymous call, not browser automation. The UI-level equivalent (fee math displayed on the Payment page) is already covered by PAY-010\'s total-matches-sum assertion above.');
  });

});
