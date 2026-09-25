import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, verifyRegistration, appointmentSelection, addGuests, verifyPersonAccountCreatedOrTagged, checkPersonAccountExists, verifyGuestRegistration, verifySummitEventFeeAndPayment, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, clickPayButtonWithRetry, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, ensureEventAppointments } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { createFlowState } from '../../../utils/flowStateManager';

// PARKED — known-gap tracker, not part of the regular Regression/Smoke run.
//
// Moved out of tests/summitEvents/Regression/summit_6_AllFeatures.spec.ts
// (2026-09-24), where this same final step used to run non-blocking (its
// result was never asserted) because of a known org-side defect: Salesforce
// auto-creates a Contact for the "All Features" event's guest even though
// this event's guest questions collect no email. Here the same check is
// wired as a real, blocking assertion instead — so this spec is EXPECTED TO
// FAIL until that org-side behavior is fixed. Re-run it after a fix lands;
// once it passes, the check can move back into summit_6_AllFeatures.spec.ts
// proper (or stay here as regression coverage for the fix).
//
// The rest of this file duplicates summit_6_AllFeatures.spec.ts's event-setup
// + full paid/donation/guest/appointment/payment registration flow verbatim
// — the guest-Contact check can't be verified without a real completed
// registration to check the resulting guest record against.

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type === 'allEventFeatures');

// Deliberately its own flow-state file — must not share state with
// summit_6_AllFeatures.spec.ts's summitAllFeaturesFlowState.json.
const flow = createFlowState('summitAllFeaturesGuestContactBugFlowState.json');

test.describe('[Known gap] Summit Event Registration — guest Contact should not be created', () => {

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        await ensureEventAppointments(eventId!);
        flow.markPassed('eventCreated');
    });

    test('[UEP-SUMMIT-63][UEP-SUMMIT-68][UEP-SUMMIT-70][UEP-SUMMIT-76] Registering for Summit, then verify guest Contact was NOT created', async ({ page }) => {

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

        await test.step('[UEP-SUMMIT-55][UEP-SUMMIT-61] Payment screen validation', async () => {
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

        await test.step('[UEP-SUMMIT-54] Verify Summit Events Fee and Payment records', async () => {

            const feeAndPaymentCreated = await verifySummitEventFeeAndPayment(registerData);
            expect(feeAndPaymentCreated, 'Summit Events Fee/Payment verification failed').toBe(true);

        });

        await test.step('Verify the Person Account Creation or tagged', async () => {
            const accountCreatedOrTagged = await verifyPersonAccountCreatedOrTagged(registerData, accountExistedBefore, existingAccountId);
            expect(accountCreatedOrTagged, 'Person Account creation/tagging verification failed').toBe(true);

        });

        await test.step('[Known gap] Verify guest Contact was NOT created (no email collected for this guest)', async () => {
            await page.waitForTimeout(1000);
            const guestRegisteredCorrectly = await verifyGuestRegistration(registerData);
            expect(
                guestRegisteredCorrectly,
                'Guest registration should not auto-create a Contact/Person Account when no guest email was collected — known org-side defect, tracked here until fixed'
            ).toBe(true);
        });

        flow.markPassed('test1');

    });

});
