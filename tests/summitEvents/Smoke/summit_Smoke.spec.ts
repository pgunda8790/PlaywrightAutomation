import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
    openRegistrationForm,
    verifyRegistration,
    addGuests,
    appointmentSelection,
    verifyPersonAccountCreatedOrTagged,
    checkPersonAccountExists,
    verifySummitEventFeeAndPayment,
    verifyEventAvailabilityAndDate,
    cancelExistingRegistrationIfPresent,
    handleAlreadyRegisteredError,
    clickPayButtonWithRetry,
    verifyGuestRegistration,
    getSummitRegistrationRows,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, ensureEventAppointments } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type === 'allEventFeatures');
const guestRegisterData = testDataRows.find(row => row.Type?.trim() === 'GuestEvent');

const flow = createFlowState('summitSmokeFlowState.json');

// Smoke suite: one fast pass over the critical path (event creation,
// registration, payment, and the records it must produce), not the full
// scenario matrix — that stays in Regression.
//
// Registration runs against the "All Features" event since it exercises the
// most of the registration form in one pass (donation + guest + appointment
// + paid). That event's guest questions collect no email though, so
// guest-record creation can't be verified against it — Salesforce
// auto-creates a Contact regardless of that (known org-side gap, tracked in
// tests/summitEvents/NotDeployed/summit_6_AllFeatures_GuestContactCreated.spec.ts).
// The guest-record check below runs against the separate "Guest Event"
// instead, whose guest questions do support it, so smoke still gets a real,
// currently-passing signal for that check rather than a known-broken one.
test.describe('Summit Smoke - Critical Path', () => {

    test('[Smoke] Summit Event needs to be created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        await ensureEventAppointments(eventId!);
        flow.markPassed('eventCreated');
    });

    test('[Smoke] Register for Summit, verify registration, fee/payment records and Person Account', async ({ page }) => {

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
        });

        await test.step('Validate Event Cost', async () => {
            await expect(register.eventCost).toBeVisible();
            await expect(register.additionalFee).toBeVisible();
            const actualCost = await register.eventCostValue.innerText();
            expect(actualCost.trim()).toBe(`$${parseFloat(registerData.eventCost).toFixed(2)}`);
            const additionalFee = await register.additionalFeeCost.innerText();
            expect(additionalFee.trim()).toBe(`$${registerData.additionalFee}`);
        });

        await test.step('Validate donation fields and add Donation if required', async () => {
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

        await test.step('Payment screen validation', async () => {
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

        await test.step('Verify the event confirmation', async () => {
            await expect(register.eventConfirmationMessage).toBeVisible();
            const isRegistered = await verifyRegistration(registerData);
            await expect(isRegistered, 'Registration verification failed').toBe(true);
        });

        await test.step('Verify Summit Events Fee and Payment records', async () => {
            const feeAndPaymentCreated = await verifySummitEventFeeAndPayment(registerData);
            expect(feeAndPaymentCreated, 'Summit Events Fee/Payment verification failed').toBe(true);
        });

        await test.step('Verify the Person Account Creation or tagged', async () => {
            const accountCreatedOrTagged = await verifyPersonAccountCreatedOrTagged(registerData, accountExistedBefore, existingAccountId);
            expect(accountCreatedOrTagged, 'Person Account creation/tagging verification failed').toBe(true);
        });

        flow.markPassed('mainRegistrationDone');
    });

    test('[Smoke] Guest Event needs to be created', async () => {
        const eventId = await ensureSummitEventReady(guestRegisterData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${guestRegisterData?.EventName}" — event was not created/verified`).toBeTruthy();
        flow.markPassed('guestEventCreated');
    });

    test('[Smoke] Register a guest and verify guest record creation', async ({ page }) => {

        test.skip(!flow.hasPassed('guestEventCreated'), 'Skipping: Guest event creation test did not pass');

        await cancelExistingRegistrationIfPresent(guestRegisterData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, guestRegisterData);

        await test.step('Fill Attendee Registration details', async () => {
            await verifyEventAvailabilityAndDate(page, register, guestRegisterData);
            await openRegistrationForm(page, register);
            await register.firstName.fill(String(guestRegisterData.FirstName));
            await register.lastName.fill(String(guestRegisterData.LastName));
            await register.email.fill(String(guestRegisterData.Email));
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, guestRegisterData);
        });

        await test.step('Add guest', async () => {
            await expect(register.guestStep).toBeVisible();
            await register.noOfGuests.click();
            await addGuests(page, guestRegisterData);
            await register.nextButton.click();
        });

        await test.step('Verify the event confirmation and guest record creation', async () => {
            while (!(await register.eventConfirmationMessage.isVisible())) {
                await register.nextButton.click();
            }
            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            const isRegistered = await verifyRegistration(guestRegisterData);
            expect(isRegistered, 'Registration verification failed').toBe(true);
            const isGuestRegistered = await verifyGuestRegistration(guestRegisterData);
            expect(isGuestRegistered, 'Guest registration verification failed').toBe(true);
        });

        flow.markPassed('guestRegistrationDone');
    });

});
