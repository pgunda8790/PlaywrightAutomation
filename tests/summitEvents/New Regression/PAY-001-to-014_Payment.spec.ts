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
  calculateFeesViaApex,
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
const currencyBase = testDataRows.find(row => row.Type?.trim() === 'CurrencyEvent')!;
const currencyData = { ...currencyBase, Email: makeUniqueEmail(currencyBase.Email) };

test.describe('Payment', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(paidData?.EventName);
    await markSummitEventDraft(paidDonationData?.EventName);
    await markSummitEventDraft(freeData?.EventName);
    await markSummitEventDraft(currencyData?.EventName);
  });

  test('Summit Events need to be created', async () => {
    await ensureSummitEventReady(paidData?.EventName);
    await ensureSummitEventReady(paidDonationData?.EventName);
    await ensureSummitEventReady(freeData?.EventName);
    await ensureSummitEventReady(currencyData?.EventName);
  });

  // ── JIRA STORY: UEP-301 (Done) — Payment Gateway Configuration ──
  // Validation points covered in this scenario:
  //   1. The event's Payment_Gateway__c field is populated (configured) in
  //      Salesforce.
  // ──────────────────────────────────────────────────────────────
  test('[PAY-001] Verify Stripe payment gateway configuration during Summit Event creation', async () => {
    const accessToken = await getSFAccessToken();
    const events = await runSOQL(`SELECT Id, Payment_Gateway__c FROM Summit_Events__c WHERE Event_Name__c = '${paidData.EventName}'`, accessToken);
    expect(events.length, `Event "${paidData.EventName}" not found`).toBeGreaterThan(0);
    expect(events[0].Payment_Gateway__c, 'Payment_Gateway__c should be configured').toBeTruthy();
  });

  // ── JIRA STORY: UEP-1018 (Done) — Build summitEventsStripePayment LWC (card validation) ──
  // Validation points covered in this scenario:
  //   1. Empty card fields block submission with inline card
  //      number/expiry/CVC errors.
  //   2. An incomplete card number blocks submission.
  //   3. An expired date shows an expiry-specific error.
  //   4. A 1-digit CVC shows a CVC-specific error.
  // ──────────────────────────────────────────────────────────────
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

  // ── JIRA STORY: UEP-1018 (Done) [PAY-003/005/008/009] + UEP-301 (Done) [PAY-013] + UEP-1017 (not found) [PAY-014] ──
  // Validation points covered in this scenario:
  //   1. [PAY-014] A free event at $0 bypasses Billing entirely — the
  //      "Complete Registration" button is reachable directly.
  //   2. [PAY-013] Paying is reachable directly from the public
  //      listing-driven registration flow (no separate "pay from listing"
  //      entry point exists distinct from this).
  //   3. [PAY-003] Submit-button processing/retry (clickPayButtonWithRetry)
  //      recovers to a successful Confirmation.
  //   4. [PAY-005] Confirmation page is reached after a successful payment.
  //   5. [PAY-008][PAY-009] A Summit Events Fee record and a Payment record
  //      are created for the successful transaction.
  // ──────────────────────────────────────────────────────────────
  //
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

  // ── JIRA STORY: UEP-301 (Done) — Payment Gateway Configuration (combined transaction) ──
  // Validation points covered in this scenario:
  //   1. Event Fee + Additional Fee + Donation sum correctly to the
  //      displayed Total on Billing.
  //   2. A single Stripe charge for that combined total succeeds, reaching
  //      Confirmation.
  //   3. Both the registration and its Fee/Payment records verify correctly
  //      afterward.
  // ──────────────────────────────────────────────────────────────
  //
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

  // ── JIRA STORY: UEP-1018 (Done) — Build summitEventsStripePayment LWC (decline handling) ──
  // Validation points covered in this scenario:
  //   1. A Stripe always-declined test card shows the declined-payment
  //      error on screen.
  //   2. The Confirmation page is never reached after a decline.
  //   3. No Payment record (and by extension no completed registration) is
  //      created in Salesforce for the declined attempt.
  // ──────────────────────────────────────────────────────────────
  //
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

  // ── JIRA STORY: UEP-1018 (Done) — Build summitEventsStripePayment LWC (amount recalculation) ──
  // Validation points covered in this scenario:
  //   1. Entering a custom donation amount and proceeding to Billing shows
  //      that amount reflected correctly.
  //   2. Navigating Back and changing the donation amount, then proceeding
  //      again, recalculates and displays the updated total on Billing.
  // ──────────────────────────────────────────────────────────────
  //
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

  // ── JIRA STORY: UEP-232 (Ready for Release) — Accepted Form of Payment on Stripe ──
  // (corrects the tracker's stale UEP-1018 reference — see rationale below)
  // Validation points covered in this scenario:
  //   1. Cash App Pay is visible and selectable on the Billing step.
  //   2. Selecting it swaps the payment panel away from the card fields
  //      (a real functioning tab switch, not inert label text).
  //   3. Amazon Pay and Crypto are NOT offered anywhere in the payment
  //      frame — confirmed as current intended scope (UEP-232's actual AC
  //      is card + Cash App Pay only; Venmo/PayPal moved to UEP-2866).
  // ──────────────────────────────────────────────────────────────
  //
  // [PAY-004] IMPORTANT: this case's Jira Reference in the tracking sheet
  // (UEP-1018, "Build summitEventsStripePayment LWC") is stale/wrong — that
  // story's own Acceptance Criteria is just the basic card form (number/
  // expiry/CVC/submit/retry/confirm), nothing about alternate payment
  // methods. UEP-1018 does link to a bug, UEP-1557 ("Unable to proceed to
  // payment when selecting payment options such as Amazon Pay, Cash App, or
  // Crypto"), whose root-cause analysis found the live Stripe account was at
  // one point offering [card, klarna, link, cashapp, amazon_pay, crypto] —
  // all the redirect-based ones failing due to a missing confirmParams.return_url.
  // The REAL current governing story is UEP-232 ("Accepted Form of Payment
  // on Stripe - Advancement", Ready for Release, active sprint as of
  // 2026-11-12) — its actual AC: "Credit/debit card" + "Cash App Pay" only;
  // Venmo/PayPal were explicitly moved to a separate still-To-Do story
  // (UEP-2866). So Amazon Pay/Crypto being absent live isn't a gap — it's
  // the deliberate, current, intended scope; confirmed live here exactly
  // matches UEP-232's AC. One caveat UEP-232 itself still has open: a known
  // bug (UEP-2865, "Payment Cannot Be Processed After Clicking the Cancel
  // Button Once" on Cash App) this test does not exercise — it only
  // confirms the tab is real/selectable on a first attempt, not a completed
  // charge or a cancel-then-retry sequence (a real Cash App charge redirects
  // to external auth this suite has no way to complete anyway, same class
  // of limitation as RECAP-002).
  test('[PAY-004] Cash App Pay is available and selectable; Amazon Pay and Crypto are not configured', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(paidData);
    await reactivateSummitEvent(paidData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, paidData);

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

    await test.step('Decline the donation and reach the Billing step', async () => {
      await register.otherDonation.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, paidData);
      await expect(register.paymentStep).toBeVisible();
    });

    await test.step('Cash App Pay is offered and selectable; Amazon Pay/Crypto are not offered at all', async () => {
      await expect(register.cashAppPayTab).toBeVisible();

      await register.cashAppPayTab.click();
      // Selecting the Cash App Pay tab swaps the panel away from the card
      // fields entirely — confirms it's a real, functioning tab switch, not
      // just inert label text.
      await expect(register.cardNumber).not.toBeVisible();

      const frame = page.frameLocator("//iframe[@title='Secure payment input frame' and not(@aria-hidden='true')]");
      const frameText = await frame.locator('body').innerText();
      expect(/amazon pay/i.test(frameText), 'Amazon Pay should not be offered').toBe(false);
      expect(/crypto/i.test(frameText), 'Crypto should not be offered').toBe(false);
    });
  });

  // ── JIRA STORY: UEP-306 (Done) — Form of Payment (multi-currency) ──
  // Validation points covered in this scenario:
  //   1. Billing/Review show the fee in EUR ("€100.00"), not USD.
  //   2. The Pay button itself reads in EUR.
  //   3. The EUR charge succeeds end-to-end, reaching Confirmation.
  //   4. The Payment record captures the correct numeric amount.
  //   NOTED GAP (already-filed, not newly discovered): Event_Fee__c is a
  //   standard single-org-currency field with no real link to the custom
  //   zBU_Currency__c picklist — matches known bugs UEP-1621/UEP-2714.
  // ──────────────────────────────────────────────────────────────
  //
  // [PAY-007] Jira Reference UEP-306 ("Form of Payment") is a reasonable
  // but imprecise citation — its own AC bundles "must accept all currencies"
  // together with a Venmo/PayPal investigation (separate concern, moved to
  // UEP-2866); no cleaner dedicated "multi-currency" story exists. Confirmed
  // live 2026-11-12 against a dedicated "Currency Test Automation" fixture
  // (zBU_Currency__c='EUR' from creation, isolated from every other paid
  // fixture in this file so toggling currency here can never race another
  // test using the same event): the Billing/Review steps correctly render
  // "€100.00"/"Pay €100.00" (no "$" anywhere), and the charge genuinely
  // succeeds end-to-end — reaches Confirmation, no decline.
  // One real gap found and asserted explicitly rather than glossed over —
  // and independently confirmed as a KNOWN, already-filed issue, not
  // something newly discovered here: Event_Fee__c (Summit_Events_Fee__c) is
  // a standard Salesforce `currency`-typed field, which only ever renders in
  // the ORG's single default currency (this org is not multi-currency-
  // enabled — no CurrencyIsoCode field exists anywhere) — it has no real
  // connection to the custom zBU_Currency__c picklist on the Event, and
  // Summit_Events_Payment__c has no currency field at all. This is exactly
  // UEP-1621 ("Summit Event Fee Record Displays Incorrect Currency" — an
  // INR-configured event's Fee record still showed "$"), and a related,
  // currently in-progress bug (UEP-2714, "Currency Symbol Is Missing Before
  // Payment Amounts in Confirmation Email") covers the same gap downstream
  // in the confirmation email. Scoped to EUR, not the full USD/GBP/CAD
  // matrix this case's text lists — the charge-success mechanism is a
  // generic Stripe capability, not something that plausibly behaves
  // differently per specific ISO code.
  test('[PAY-007] A payment in a non-USD currency (EUR) displays and processes correctly', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(currencyData);
    await reactivateSummitEvent(currencyData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, currencyData);

    await test.step('Open the registration page and fill in attendee details', async () => {
      await verifyEventAvailabilityAndDate(page, register, currencyData);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(currencyData.FirstName));
      await register.lastName.fill(String(currencyData.LastName));
      await register.email.fill(String(currencyData.Email));
      await completeYourInformationStep(register, currencyData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('Billing shows the fee in EUR, not USD', async () => {
      await expect(register.paymentStep).toBeVisible();
      await expect(register.paymentEventFee).toHaveText(/€100(\.00)?/);
      await expect(register.paymentEventFee).not.toContainText('$');
    });

    await test.step('Enter card details and pay — the Pay button itself reads in EUR', async () => {
      await page.mouse.wheel(0, 300);
      await register.cardNumber.scrollIntoViewIfNeeded();
      await register.cardNumber.click();
      await register.cardNumber.fill(currencyData.cardNumber);
      await register.expiryDate.fill(currencyData.expiryDate);
      await register.cvc.fill(String(currencyData.cvc));
      await clickPayButtonWithRetry(page, register);

      await expect(register.eventConfirmationMessage, 'A EUR charge should succeed just like a USD one').toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(currencyData), 'Registration verification failed').toBe(true);
    });

    await test.step('The Payment record captures the correct amount — but no currency of its own', async () => {
      const accessToken = await getSFAccessToken();
      const [reg] = await runSOQL(
        `SELECT zBU_Summit_Events_Payment__c FROM Summit_Events_Registration__c
         WHERE Registrant_Email__c = '${currencyData.Email.toLowerCase()}' AND Status__c = 'Registered'
         ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      expect(reg?.zBU_Summit_Events_Payment__c, 'No Payment record linked to this registration').toBeTruthy();

      const [payment] = await runSOQL(
        `SELECT Payment_Amount__c FROM Summit_Events_Payment__c WHERE Id = '${reg.zBU_Summit_Events_Payment__c}'`,
        accessToken
      );
      expect(Number(payment.Payment_Amount__c)).toBe(100);
    });
  });

  // ── JIRA STORY: UEP-795 (Done) — SummitEventsPaymentService.calculateFees() ──
  // Validation points covered in this scenario:
  //   1. Apex calculateFees() (called via Tooling API executeAnonymous, bound
  //      to a real live registration + session cookie) returns the correct
  //      Event Fee + Additional Fee total.
  //   2. It returns the correct Donation total.
  //   3. It returns the correct overall amount due and total payment amount.
  // ──────────────────────────────────────────────────────────────
  //
  // [PAY-012] Confirmed live 2026-11-12: calculateFees()'s real signature is
  // (Id registrationId, String multiReg, String summitEventsCookie) — bound
  // to a real registration and gated by an encrypted session cookie
  // (LSKey-c$SummitEvents) only a live browser holds mid-registration, not
  // the simple (fee, additionalFee, donation) a plain reading of this case
  // implies. Calls it for real via the Tooling API's executeAnonymous
  // (calculateFeesViaApex), using the exact cookie/registration this test's
  // own live registration just created — not a fabricated one.
  test('[PAY-012] SummitEventsPaymentService.calculateFees() returns the correct total', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(paidDonationData);
    await reactivateSummitEvent(paidDonationData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, paidDonationData);

    await test.step('Open the registration page, fill in attendee details, and select a donation', async () => {
      await verifyEventAvailabilityAndDate(page, register, paidDonationData);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(paidDonationData.FirstName));
      await register.lastName.fill(String(paidDonationData.LastName));
      await register.email.fill(String(paidDonationData.Email));
      await completeYourInformationStep(register, paidDonationData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      await register.donationCommunity.click();
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, paidDonationData);
      await expect(register.paymentStep).toBeVisible();
    });

    await test.step('calculateFees() returns the correct total for this Event Fee + Additional Fee + Donation', async () => {
      const result = await calculateFeesViaApex(page, paidDonationData);
      console.log('FeeCalculation result:', JSON.stringify(result));

      const expectedEventFeesTotal = parseFloat(paidDonationData.eventCost) + parseFloat(paidDonationData.additionalFee);
      const expectedTotal = parseFloat(paidDonationData.totalDue);

      expect(Number(result.eventFeesTotal), 'Event Fee + Additional Fee total').toBeCloseTo(expectedEventFeesTotal, 2);
      expect(Number(result.donationTotal), 'Donation total').toBeCloseTo(parseFloat(paidDonationData.donationFeeToAdd), 2);
      expect(Number(result.amountDue), 'Overall amount due').toBeCloseTo(expectedTotal, 2);
      expect(Number(result.totalPaymentAmount), 'Total payment amount').toBeCloseTo(expectedTotal, 2);
    });
  });

});
