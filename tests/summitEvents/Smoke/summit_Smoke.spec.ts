import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
    openRegistrationForm,
    completeYourInformationStep,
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
    verifyGuestPersonAccountCreated,
    getSummitRegistrationRows,
    makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, ensureEventAppointments, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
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
// + paid). The guest-record check below runs against the separate "Guest
// Event" instead, whose guest questions include a (non-required) Guest
// Email: a guest submitted with First+Last+Email all present is expected to
// get its own Person Account (see verifyGuestPersonAccountCreated) — an
// email-less guest incorrectly getting one anyway is a known active bug
// tracked separately in Regression (summit_6_AllFeatures_GuestContactCreated.spec.ts),
// not exercised here.
//
// guestBaseDetails/applyGuestEmail below keep that guest's email dynamic —
// same makeUniqueEmail + flow-state-persisted-across-retries pattern
// summit_1_SimpleFreeEvent.ts uses for its registrant email — so the
// Person Account check below is proving a NEW record got created, not
// matching a stale one left over from an earlier run of this same static
// guest name.
const guestBaseDetails = guestRegisterData?.GuestDetails;

function applyGuestEmail(email: string) {
    if (!guestBaseDetails || !guestRegisterData) return;
    const [gFirst, gLast, gPhone, gRelationship] = guestBaseDetails.split(',').map((f: string) => f.trim());
    guestRegisterData.GuestDetails = `${gFirst},${gLast},${gPhone},${gRelationship},${email}`;
}

if (guestBaseDetails && guestRegisterData) {
    const [gFirst, gLast] = guestBaseDetails.split(',').map((f: string) => f.trim());
    const persistedGuestEmail = flow.getValue('guestEmail');
    applyGuestEmail(typeof persistedGuestEmail === 'string' ? persistedGuestEmail : makeUniqueEmail(`${gFirst}${gLast}@bu.edu`));
}

test.describe('Summit Smoke - Critical Path', () => {

    // Guaranteed to run once after every test in this file regardless of
    // pass/fail — an inline call at the end of a test never runs if an
    // earlier step in that same test throws (e.g. a flaky Lightning UI step),
    // which is why events were previously found still Active after a run
    // with a failure partway through.
    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
        await markSummitEventDraft(guestRegisterData?.EventName);
    });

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
            await reactivateSummitEvent(registerData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);
            await register.firstName.fill(registerData.FirstName);
            await register.lastName.fill(registerData.LastName);
            await register.email.fill(registerData.Email);
            await completeYourInformationStep(register, registerData);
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

    test('[Smoke] Guest Event needs to be created', async ({}, testInfo) => {
        if (testInfo.retry === 0 && guestBaseDetails && guestRegisterData) {
            const [gFirst, gLast] = guestBaseDetails.split(',').map((f: string) => f.trim());
            const guestEmail = makeUniqueEmail(`${gFirst}${gLast}@bu.edu`);
            flow.setValue('guestEmail', guestEmail);
            applyGuestEmail(guestEmail);
        }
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
            await reactivateSummitEvent(guestRegisterData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, guestRegisterData);
            await openRegistrationForm(page, register);
            await register.firstName.fill(String(guestRegisterData.FirstName));
            await register.lastName.fill(String(guestRegisterData.LastName));
            await register.email.fill(String(guestRegisterData.Email));
            await completeYourInformationStep(register, guestRegisterData);
            await handleAlreadyRegisteredError(page, register, guestRegisterData);
        });

        await test.step('Add guest', async () => {
            await expect(register.guestStep).toBeVisible();
            await register.noOfGuests.click();
            await addGuests(page, guestRegisterData);
            await register.nextButton.click();
        });

        await test.step('Verify the event confirmation and guest record creation', async () => {
            // A complete guest (with email) makes the backend create a Person
            // Account as part of submission, which takes noticeably longer than
            // an email-less guest — long enough that this loop's zero-wait
            // isVisible() check can land before confirmation has rendered. Only
            // click Next while it's actually still there; once it's gone (we've
            // already submitted), stop and let the expect below do the real,
            // auto-retrying wait instead of hanging on a Next button that will
            // never reappear.
            while (!(await register.eventConfirmationMessage.isVisible())) {
                const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
                if (!nextStillThere) break;
                await register.nextButton.click();
            }
            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 30000 });
            const isRegistered = await verifyRegistration(guestRegisterData);
            expect(isRegistered, 'Registration verification failed').toBe(true);
            const guestPersonAccountCreated = await verifyGuestPersonAccountCreated(guestRegisterData);
            expect(guestPersonAccountCreated, 'Guest Person Account creation verification failed').toBe(true);
        });

        flow.markPassed('guestRegistrationDone');
    });

});
