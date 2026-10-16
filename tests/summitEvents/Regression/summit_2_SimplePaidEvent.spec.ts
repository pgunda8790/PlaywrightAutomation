import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, cancelRegistration, clickRequiredEvent, verifyRegistration, verifySummitEventFeeAndPayment, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, selectNetworkingFormat, handleAlreadyRegisteredError, getSummitRegistrationRows, verifyAllRequiredFieldErrors, clickPayButtonWithRetry } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { loginSF } from '../../../utils/auth';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'PaidEvent');

const flow = createFlowState('summitPaidEventFlowState.json');

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

let evrValue: string="";

    test('[UEP-SUMMIT-01] Summit Event needs to  created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        flow.markPassed('eventCreated');
    });

    test('[UEP-SUMMIT-22][UEP-SUMMIT-45][UEP-SUMMIT-55][UEP-SUMMIT-58] Summit Paid Event Registration EVENT Confirmation', async ({ page }) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);
        const summitSF = new summitEventSF(page,registerData);

        await test.step('Navigate to Event', async () => {

            await reactivateSummitEvent(registerData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);

        });

        await test.step('Verify required field error messages for starred fields', async () => {
        
            // Click submit without filling required fields
            await register.nextButton.click();

            // Verify error messages are visible for all required fields on this step
            await verifyAllRequiredFieldErrors(page);

        });
        
        await test.step('Fill all the attendee details', async () => {

            await register.firstName.fill(String(registerData.FirstName));
            await register.lastName.fill(String(registerData.LastName));
            await register.email.fill(String(registerData.Email));
           // await selectNetworkingFormat(page, register);
            await completeYourInformationStep(register, registerData);

        });

        await test.step('Add Donation if required',async()=>{

            await register.otherDonation.click();
            await register.nextButton.click();
        });

        await test.step('Verify the Payment Page', async () => {

            await handleAlreadyRegisteredError(page, register, registerData);
            await expect(register.paymentStep).toBeVisible();
            await expect(register.paymentEventFee).toBeVisible();
            await expect(register.paymentAdditionalEventFee).toBeVisible();
            await expect(register.paymentoptionalDonation).not.toBeVisible();

        });

        await test.step('Fill the card details', async () => {


            await page.mouse.wheel(0, 300); // scrolls down 300px
            await register.cardNumber.scrollIntoViewIfNeeded();
            await register.payButton.scrollIntoViewIfNeeded();
            await register.cardNumber.click();
            await register.cardNumber.fill(registerData.cardNumber);
            await register.expiryDate.fill(registerData.expiryDate);
            await register.cvc.fill(String(registerData.cvc));
            await clickPayButtonWithRetry(page, register);

        });

        await test.step('Verify the event confirmation', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            const eventFee = await register.paymentEventFee.innerText();
            const additionalEventFee = await register.paymentAdditionalEventFee.innerText();
            await expect(register.paymentoptionalDonation).not.toBeVisible();
            const totalCost = await register.paymenttotal.innerText();
            expect(eventFee.trim()).toBe(`$${registerData.eventCost}`);
            expect(additionalEventFee.trim()).toBe(`$${registerData.additionalFee}`);
            expect(totalCost.trim()).toBe(`$${registerData.totalDue}`);
            
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'Registration verification failed').toBe(true);

        });

        await test.step('[UEP-SUMMIT-55] Verify Summit Events Fee and Payment records', async () => {

            const feeAndPaymentCreated = await verifySummitEventFeeAndPayment(registerData);
            expect(feeAndPaymentCreated, 'Summit Events Fee/Payment verification failed').toBe(true);

        });

        await test.step('Login to SalesForce', async () => {
        
            await loginSF(page);
            await page.waitForLoadState('domcontentloaded');
            await page.waitForTimeout(5000);
            await summitSF.appLauncher.click();
        });
        
        await test.step('Navigate to SummitEventsTab', async () => {
        
            await summitSF.appSearch.fill("Summit");
            await summitSF.summitEvents.first().click();
            await summitSF.summitEventsTab.waitFor({ state: 'visible', timeout: 30000 });
            await summitSF.summitEventsTab.click();
            await page.waitForTimeout(3000);
            await summitSF.recentView.waitFor({ state: 'visible', timeout: 10000 });
            await page.waitForTimeout(1000);
            await summitSF.recentView.click();
            await page.waitForLoadState('domcontentloaded');
            await summitSF.all.click();
            // Confirms we've actually landed on the "Summit Events All" list
            // view before clickRequiredEvent (next step) navigates onward —
            // this used to wait on printableView for the same reason, but
            // that control only exists inside the unopened "List View
            // Controls" menu and was never actually visible, so it timed
            // out even once the list had fully loaded. This heading is the
            // page's own title for this exact list view, directly visible
            // with nothing to open first.
            await summitSF.summitEventsAllHeading.waitFor({ state: 'visible', timeout: 10000 });

        });
        
        await test.step('open event and cancel the registration for Attendee', async () => {

            await page.waitForLoadState('domcontentloaded');
            await clickRequiredEvent(page,registerData);
            await page.waitForLoadState('domcontentloaded');
            await cancelRegistration(page,registerData);
        });

    });
});
