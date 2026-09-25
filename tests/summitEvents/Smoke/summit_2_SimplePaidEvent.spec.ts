import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, cancelRegistration, clickRequiredEvent, verifyRegistration, verifySummitEventFeeAndPayment, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, selectNetworkingFormat, handleAlreadyRegisteredError, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { loginSF } from '../../../utils/auth';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'PaidEvent');

const flow = createFlowState('summitPaidEventFlowState.json');

test.describe('Summit Event Registration for various types', () => {

let evrValue: string="";

    test('Summit Event needs to be created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        flow.markPassed('eventCreated');
    });

    test('Summit Paid Event Registration', async ({ page }) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);
        const summitSF = new summitEventSF(page,registerData);

        await test.step('Navigate to Event', async () => {

            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);

        });

        
        await test.step('Verify required field error messages for starred fields', async () => {
        
            // Click submit without filling required fields
            await register.nextButton.click();

            // Verify error messages are visible for * fields
            await expect(register.firstNameError).toBeVisible();
            await expect(register.lastNameError).toBeVisible();
            await expect(register.emailError).toBeVisible();

        });
        
        await test.step('Fill all the attendee details', async () => {

            await register.firstName.fill(String(registerData.FirstName));
            await register.lastName.fill(String(registerData.LastName));
            await register.email.fill(String(registerData.Email));
           // await selectNetworkingFormat(page, register);
            await expect(register.appointmentStepNonActive).not.toBeVisible();
           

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
            await register.payButton.click();

        });

        await test.step('[UEP-SUMMIT-22] Verify the event confirmation', async () => {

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

        await test.step('Verify Summit Events Fee and Payment records', async () => {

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
            await summitSF.printableView.waitFor({ state: 'visible', timeout: 10000 });
        
        });
        
        await test.step('open event and cancel the registration for Attendee', async () => {


            await page.waitForLoadState('domcontentloaded');
            await clickRequiredEvent(page,registerData);
            await page.waitForLoadState('domcontentloaded');
            await cancelRegistration(page,registerData);
        });

        

    });

    test('Summit Payment Card validations check', async ({ page }) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);

        await test.step('Navigate to Event', async () => {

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
            await selectNetworkingFormat(page, register);
            await register.nextButton.click();

        });

        // Duplicate of the same scenario in summit_7_CardValidation.spec.ts — kept tagged
        // here too since it currently runs for real, but one copy is redundant.
        // NOTE: this test case's ID was recorded as UEP-SUMMIT-01 in the regression sheet,
        // but that ID already belongs to the "Summit Event Setup" test case — a duplicate
        // ID in the sheet, not a real match. Retag once QA assigns this a real number.
        await test.step('[UEP-SUMMIT-PENDING-ID] Validate Card validation — inline errors block submission', async () => {

            await register.cardNumber.scrollIntoViewIfNeeded();
            await register.payButton.scrollIntoViewIfNeeded();
            await register.payButton.click();
            await register.cardNumber.scrollIntoViewIfNeeded();
            await expect(register.cardNumberError).toBeVisible();
            await expect(register.expiryDateError).toBeVisible();
            await expect(register.cvcError).toBeVisible();
            await register.cardNumber.click();
            await register.cardNumber.fill('4242');
            await register.payButton.click();
            await expect(register.cardNumberError).toBeVisible();


            // 3. Enter valid card number + expired date + valid CVC — verify expiry error shown

            await register.cardNumber.click();
            await register.cardNumber.fill(registerData.cardNumber);
            await register.expiryDate.fill('01/20'); // expired date
            await register.cvc.click();
            await register.cvc.fill(String(registerData.cvc));
            await register.payButton.click();
            await expect(register.cardExpiredBannerError).toBeVisible();

            //4. Enter valid card number + valid expiry + 1-digit CVC — verify CVC error shown
            await register.cardNumber.scrollIntoViewIfNeeded();
            await register.cardNumber.click();
            await register.cardNumber.fill(registerData.cardNumber);
            await register.expiryDate.fill(registerData.expiryDate);
            await register.cvc.fill('1'); // 1-digit invalid CVC
            await register.payButton.click();
            await expect(register.cvcError).toBeVisible();


        });

    });

});
