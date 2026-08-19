import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyRegistration, appointmentSelection, addGuests, verifySummitEventFeeAndPayment, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, checkPersonAccountExists, handleAlreadyRegisteredError, clickPayButtonWithRetry, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, ensureEventAppointments } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type === 'allEventFeatures');

const flow = createFlowState('summitStripeTransactionFlowState.json');

test.describe('Summit Event Registration', () => {

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        if (eventId) await ensureEventAppointments(eventId);
    });

    test('[UEP-SUMMIT-57][UEP-SUMMIT-78]Verify Stripe transaction amount matches the sum of registration fee and donation amount', async ({ page }) => {

        flow.resetState();

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await checkPersonAccountExists(registerData);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);

        await test.step('Fill Attendee Registration details', async () => {

            await expect(register.loginLink).toBeVisible({ timeout: 15000 });
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await register.registerButton.click();
            await register.firstName.fill(registerData.FirstName);
            await register.lastName.fill(registerData.LastName);
            await register.email.fill(registerData.Email);

        });

        await test.step('Validate Event Cost', async () => {

            await expect(register.eventCost).toBeVisible();
            await expect(register.additionalFee).toBeVisible();
            const actualCost = await register.eventCostValue.innerText();
            expect(actualCost.trim()).toBe(`$${parseFloat(registerData.eventCost).toFixed(2)}`);
            const additionalFee = await register.additionalFeeCost.innerText();
            expect(additionalFee.trim()).toBe(`$${registerData.additionalFee}`);

        });

        await test.step('Validate donation fields and add Donation', async () => {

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
            await addGuests(page, registerData);
            await register.nextButton.click();

        });

        await test.step('Appointment selection screen', async () => {
            await expect(register.appointmentStep).toBeVisible();
            await appointmentSelection(page, registerData);
            await register.nextButton.click();

        });

        await test.step('[UEP-SUMMIT-57] Verify final Stripe transaction total equals Event Fee + Additional Fee + Donation', async () => {

            await handleAlreadyRegisteredError(page, register, registerData);
            await expect(register.paymentStep).toBeVisible();
            await expect(register.paymentDue).toBeVisible();

            const eventFeeText = await register.paymentEventFee.innerText();
            const additionalEventFeeText = await register.paymentAdditionalEventFee.innerText();
            const optionalDonationText = await register.paymentoptionalDonation.innerText();
            const totalCostText = await register.paymenttotal.innerText();

            const eventFeeVal = parseFloat(eventFeeText.replace(/[^0-9.]/g, ''));
            const additionalEventFeeVal = parseFloat(additionalEventFeeText.replace(/[^0-9.]/g, ''));
            const optionalDonationVal = parseFloat(optionalDonationText.replace(/[^0-9.]/g, ''));
            const totalCostVal = parseFloat(totalCostText.replace(/[^0-9.]/g, ''));

            const expectedTotal = eventFeeVal + additionalEventFeeVal + optionalDonationVal;

            expect(
                totalCostVal,
                `Stripe transaction total ($${totalCostVal}) must equal Event Fee ($${eventFeeVal}) + Additional Fee ($${additionalEventFeeVal}) + Donation ($${optionalDonationVal}) = $${expectedTotal}`
            ).toBeCloseTo(expectedTotal, 2);

            // Cross-check against the expected values from test data as well
            expect(eventFeeText.trim()).toBe(`$${registerData.eventCost}`);
            expect(additionalEventFeeText.trim()).toBe(`$${registerData.additionalFee}`);
            expect(optionalDonationText.trim()).toBe(`$${registerData.donationFee}`);
            expect(totalCostText.trim()).toBe(`$${registerData.totalDue}`);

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

        await test.step('Verify the event confirmation and Stripe payment record', async () => {
            await expect(register.eventConfirmationMessage).toBeVisible();
            const isRegistered = await verifyRegistration(registerData);
            await expect(isRegistered, 'Registration verification failed').toBe(true);

            const feeAndPaymentCreated = await verifySummitEventFeeAndPayment(registerData);
            expect(feeAndPaymentCreated, 'Summit Events Fee/Payment verification failed').toBe(true);
        });

        flow.markPassed('test1');

    });

});
