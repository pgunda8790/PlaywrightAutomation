import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, verifyRegistration,cancelRegistration,clickRequiredEvent,appointmentSelection,addGuests,verifyPersonAccountCreatedOrTagged,checkPersonAccountExists, verifyGuestRegistration, verifySummitEventFeeAndPayment, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, selectNetworkingFormat, handleAlreadyRegisteredError, clickPayButtonWithRetry, getSummitRegistrationRows} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, ensureEventAppointments } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { loginSF } from '../../../utils/auth';
import { summitEventSF} from '../../../pages/summitEvents/summitEventPage';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type === 'allEventFeatures');

const flow = createFlowState('summitAllFeaturesFlowState.json');

test.describe('Summit Event Registration', () => {

    test('Summit Event needs to be created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        await ensureEventAppointments(eventId!);
        flow.markPassed('eventCreated');
    });

    test('Registering for Summit', async ({ page }) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        const { exists: accountExistedBefore, accountId: existingAccountId } = await checkPersonAccountExists(registerData);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);
        
        await test.step('Fill Attendee Registration details', async () => {

            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);
            await register.firstName.fill(registerData.FirstName);
            await register.lastName.fill(registerData.LastName);
            await register.email.fill(registerData.Email);
            //await selectNetworkingFormat(page, register);
            
        });

        await test.step('Validate Event Cost',async()=>{

            await expect(register.eventCost).toBeVisible();
            await expect(register.additionalFee).toBeVisible();
            const actualCost = await register.eventCostValue.innerText();
            expect(actualCost.trim()).toBe(`$${parseFloat(registerData.eventCost).toFixed(2)}`);
            const additionalFee = await register.additionalFeeCost.innerText();
            expect(additionalFee.trim()).toBe(`$${registerData.additionalFee}`);
            

        });

        await test.step('Validate donation fields and add Donation if required',async()=>{
        
            await expect(register.donationCommunity).toBeVisible();
            await register.donationDropdown.click();
            await register.donationCommunity.click();
            await register.donationAmount.click();
            await register.nextButton.click();
        });
        

        await test.step('Guest Registration Screen', async () => {
            await expect(register.guestStep).toBeVisible();
            await page.waitForLoadState('domcontentloaded');
            await register.noOfGuests.click();
            await addGuests(page,registerData);
            await register.nextButton.click();


        });

        await test.step('Appointment selection screen', async () => {
            await expect(register.appointmentStep).toBeVisible();
            await appointmentSelection(page,registerData);
            await register.nextButton.click();

        });

         await test.step('[UEP-SUMMIT-55][UEP-SUMMIT-61] Payment screen validation',async()=>
        {
            await handleAlreadyRegisteredError(page, register, registerData);
            await expect(register.paymentStep).toBeVisible();
            await expect(register.paymentDue).toBeVisible();
            const eventFee = await register.paymentEventFee.innerText();
            const additionalEventFee = await register.paymentAdditionalEventFee.innerText();
            const optionalDonation = await register.paymentoptionalDonation.innerText();
            const totalCost = await register.paymenttotal.innerText();
            expect(eventFee.trim()).toBe(`$${registerData.eventCost}`);
            expect(additionalEventFee.trim()).toBe(`$${registerData.additionalFee}`);
            expect(optionalDonation.trim()).toBe(`$${registerData.donationFee}`);
            expect(totalCost.trim()).toBe(`$${registerData.totalDue}`);
            await page.mouse.wheel(0, 300); // scrolls down 300px
            await register.cardNumber.scrollIntoViewIfNeeded();
            await register.payButton.scrollIntoViewIfNeeded();
            await register.cardNumber.click();
            await register.cardNumber.fill(registerData.cardNumber);
            await register.expiryDate.fill(registerData.expiryDate);
            await register.cvc.click();
            await register.cvc.fill(String(registerData.cvc));
            await register.cvc.blur();
            await clickPayButtonWithRetry(page, register);
        });

        
        await test.step('[UEP-SUMMIT-56] Verify the event confirmation', async () => {
            await expect(register.eventConfirmationMessage).toBeVisible();
            const eventFee = await register.paymentEventFee.innerText();
            const additionalEventFee = await register.paymentAdditionalEventFee.innerText();
            const optionalDonation = await register.paymentoptionalDonation.innerText();
            const totalCost = await register.paymenttotal.innerText();
            expect(eventFee.trim()).toBe(`$${registerData.eventCost}`);
            expect(additionalEventFee.trim()).toBe(`$${registerData.additionalFee}`);
            expect(optionalDonation.trim()).toBe(`$${registerData.donationFee}`);
            expect(totalCost.trim()).toBe(`$${registerData.totalDue}`);
            const isRegistered = await verifyRegistration(registerData);
            await expect(isRegistered, 'Registration verification failed').toBe(true);
        });

        await test.step('Verify Summit Events Fee and Payment records', async () => {

            const feeAndPaymentCreated = await verifySummitEventFeeAndPayment(registerData);
            expect(feeAndPaymentCreated, 'Summit Events Fee/Payment verification failed').toBe(true);

        });

        await test.step('Verify the Person Account Creation or tagged',async()=>{
            const accountCreatedOrTagged = await verifyPersonAccountCreatedOrTagged(registerData,accountExistedBefore,existingAccountId);
            expect(accountCreatedOrTagged, 'Person Account creation/tagging verification failed').toBe(true);

        });

        await test.step('Verify Guest Registration',async()=>{
            await page.waitForTimeout(1000);
            await verifyGuestRegistration(registerData);
        });

        flow.markPassed('test1');

    });

    test('Cancel the registration for Attendee', async ({ page }) => {
        test.skip(!flow.hasPassed('test1'), 'Skipping: Test 1 did not pass');

        const summitSF = new summitEventSF(page,registerData);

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

        await test.step('Verify related-list panels display on the event record', async () => {

            // Instances/Questions/Appointment Types are fixed, idempotent
            // config for this event (ensureSummitEventReady/ensureEventAppointments
            // always leave exactly 1/2/3), so an exact count is safe to assert.
            // Registrations accumulates across every past run of this spec
            // (cancelling only changes Status__c, it never deletes the
            // record), so only presence is checked there, not an exact count.
            await expect(summitSF.summitEventsInstancesPanel).toContainText('Summit Events Instances (1)');
            await expect(summitSF.summitEventsQuestionsPanel).toContainText('Summit Events Questions (2)');
            await expect(summitSF.summitEventsAppointmentTypesPanel).toContainText('Summit Events Appointment Types (3)');
            await expect(summitSF.summitEventsRegistrationsPanel).toBeVisible();

        });

    });

});