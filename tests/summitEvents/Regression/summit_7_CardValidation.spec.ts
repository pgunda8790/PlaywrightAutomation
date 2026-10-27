import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, cancelRegistration, clickRequiredEvent, verifyRegistration, verifyEventAvailabilityAndDate, selectNetworkingFormat, getSummitRegistrationRows, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { loginSF } from '../../../utils/auth';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
// Card validation needs a Payment page to actually reach — "cardValidation"
// pointed at "Free Event Automation" (a free event), which skips straight to
// confirmation with no card fields to validate. Reuse the "PaidEvent" row
// ("Paid Event Automation") instead, same as summit_2_SimplePaidEvent.spec.ts.
const registerData = testDataRows.find(row => row.Type?.trim() === 'PaidEvent');

const flow = createFlowState('summitCardValidationFlowState.json');

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

let evrValue: string="";

    test('UEP-SUMMIT-18 Summit Event needs to  created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        flow.markPassed('eventCreated');
    });

    test('[UEP-SUMMIT-18] [UEP-SUMMIT-28] Summit Payment Card validations check', async ({ page }) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);

        // 2026-10 wizard redesign: Billing's card entry no longer ends in its
        // own "Pay $..." button — it now requires "Continue to Review" first
        // (see clickPayButtonWithRetry's own comment). Stripe's field-level
        // validation errors this test checks for are triggered by attempting
        // to advance regardless of which button does it, so target whichever
        // one is actually showing.
        const submitButton = page.locator("//button[normalize-space()='Continue to Review']").or(register.payButton);

        await test.step('Navigate to Event', async () => {

            await reactivateSummitEvent(registerData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);

        });

        await test.step('Fill all the attendee details', async () => {

            await register.firstName.fill(String(registerData.FirstName));
            await register.lastName.fill(String(registerData.LastName));
            await register.email.fill(String(registerData.Email));
            //await selectNetworkingFormat(page, register);
            await completeYourInformationStep(register, registerData);

            // Tickets isn't always the next step for every event type (see
            // passTicketsStep's own comment) — only click through it if it's
            // actually what we landed on.
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }

        });

        await test.step('Add Donation if required', async () => {

            // "Paid Event Automation" has Display_Optional_Donation__c enabled,
            // so the "Other" donation option must be acknowledged before Next
            // will proceed to the Payment page — see summit_2_SimplePaidEvent.spec.ts.
            await register.otherDonation.click();
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, registerData);

        });

        await test.step('Verify the Payment Page', async () => {

            await expect(register.paymentStep).toBeVisible();

        });

        // NOTE: this test case's ID was recorded as UEP-SUMMIT-01 in the regression sheet,
        // but that ID already belongs to the "Summit Event Setup" test case — a duplicate
        // ID in the sheet, not a real match. Retag once QA assigns this a real number.
        await test.step('Validate Card validation — inline errors block submission', async () => {

            await page.mouse.wheel(0, 300); // scrolls down 300px
            await register.cardNumber.scrollIntoViewIfNeeded();
            await submitButton.scrollIntoViewIfNeeded();
            await submitButton.click();
            await register.cardNumberError.scrollIntoViewIfNeeded();
            await expect(register.cardNumberError).toBeVisible();
            await expect(register.expiryDateError).toBeVisible();
            await expect(register.cvcError).toBeVisible();
            await register.cardNumber.click();
            await register.cardNumber.fill('4242');
            await submitButton.click();
            await expect(register.cardNumberError).toBeVisible();

            // 3. Enter valid card number + expired date + valid CVC — verify expiry error shown

            await register.cardNumber.click();
            await register.cardNumber.fill(registerData.cardNumber);
            await register.expiryDate.fill('01/20'); // expired date
            await register.cvc.click();
            await register.cvc.fill(String(registerData.cvc));
            await submitButton.click();
            await expect(register.expiryDateError).toBeVisible();

            //4. Enter valid card number + valid expiry + 1-digit CVC — verify CVC error shown
            await register.cardNumber.scrollIntoViewIfNeeded();
            await register.cardNumber.click();
            await register.cardNumber.fill(registerData.cardNumber);
            await register.expiryDate.fill(registerData.expiryDate);
            await register.cvc.click();
            await register.cvc.fill('1'); // 1-digit invalid CVC
            // Stripe's payment iframe is cross-origin — clicking payButton in the
            // parent page doesn't reliably fire a blur event on the still-focused
            // CVC input inside it, so Stripe can be left without having committed/
            // rendered this field's validation error yet when the assertion below
            // checks for it (intermittent — same explicit-blur pattern already
            // used before payButton.click() elsewhere, e.g. summit_6_AllFeatures).
            await register.cvc.blur();
            await submitButton.click();
            await expect(register.cvcError).toBeVisible();

        });

    });

});
