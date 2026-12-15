import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
    openRegistrationForm,
    completeYourInformationStep,
    passTicketsStep,
    verifyRegistration,
    verifyRegistrationCancelled,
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
    openMultiLevelRegistrationForm,
    selectMultiLevelInstances,
    completeMultiLevelYourInformationStep,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, ensureEventAppointments, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { createFlowState } from '../../../utils/flowStateManager';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { loginSF } from '../../../utils/auth';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL } from '../../../utils/apiHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type === 'allEventFeatures');
const guestRegisterData = testDataRows.find(row => row.Type?.trim() === 'GuestEvent');
// Static identity, same convention as registerData/guestRegisterData above —
// cancelExistingRegistrationIfPresent cleans up any leftover "Registered"
// record from a prior run before re-registering under the same identity.
const freeEventData = testDataRows.find(row => row.Type?.trim() === 'FreeEvent');
// Unique email AND a dedicated name (not the fixture's real "Khusnud1
// Tabassum1") — confirmed live via direct SOQL that name is shared by several
// other New Regression specs (PAY-014, RECAP-001, etc.) that each register
// under a fresh makeUniqueEmail but never cancel afterward, so "Free Event
// Automation" has accumulated dozens of uncancelled "Registered" rows under
// that exact name. A dedicated name was meant to sidestep the ambiguity, but
// confirmed live 2026-12-11 it wasn't enough on its own: this exact Smoke
// scenario runs daily and had left ITS OWN "SmokeTest Cancellation" row stuck
// "Registered" for 7 straight days (Dec 5-11) — the cancellation step below
// was cancelling some other "SmokeTest Cancellation" row instead each time.
// The actual fix (see the cancellation test below) is navigating straight to
// the exact record by Id (SOQL lookup on this run's own unique Email) instead
// of summitEventSF.getEVRLinkByName's name-based row lookup at all — removes
// the ambiguity regardless of how many rows share this name.
const freeEventSmokeData = freeEventData
  ? { ...freeEventData, FirstName: 'SmokeTest', LastName: 'Cancellation', Email: makeUniqueEmail(freeEventData.Email) }
  : freeEventData;
const MULTI_LEVEL_EVENT = 'Multi-Level Event Automation';
const MULTI_LEVEL_INSTANCE = 'Future Leaders Networking Session';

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
        await markSummitEventDraft(freeEventData?.EventName);
        await markSummitEventDraft(MULTI_LEVEL_EVENT);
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

        await test.step('Open the registration page and fill in attendee details', async () => {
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

        // Confirmed live (2026-11, same finding as New Regression's GUEST-004):
        // for "All Features Event Automation" the step order is Your
        // Information -> Guests -> Sessions/Tickets -> Donation -> Billing ->
        // Review -> Confirmation — Guests and Appointment selection come
        // immediately after Information, before Event Cost/Donation are even
        // reachable, not after as this test originally assumed (pre-2026-10
        // wizard redesign).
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

        // Confirmed live via the same debug trace above: the full step list is
        // ["Your Information","Guests","Sessions","Tickets","Donation",
        // "Billing","Review","Confirmation"] — a "Tickets" step now sits
        // between Sessions/Appointment and Donation that this test never used
        // to need to handle (introduced by the same 2026-10 wizard redesign).
        if (await register.ticketsStepActive.isVisible().catch(() => false)) {
            await test.step('Tickets step', async () => {
                await passTicketsStep(register);
            });
        }

        // The dedicated "Event Cost"/"Additional Fee" display this used to
        // check no longer exists as its own screen (confirmed live — the
        // flow now goes straight from Tickets to Donation). The exact same
        // registerData.eventCost/additionalFee values are already correctly
        // verified below, via the proven paymentEventFee/paymentAdditionalEventFee
        // locators on the Billing step, so this was redundant dead weight
        // once its own locators stopped resolving — removed rather than
        // relocated.

        await test.step('Validate donation fields and add Donation if required', async () => {
            await expect(register.donationCommunity).toBeVisible();
            await register.donationDropdown.click();
            await register.donationCommunity.click();
            await register.donationAmount.click();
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

        await test.step('Open the registration page and fill in attendee details', async () => {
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
            // Lands on Review next, whose final-submit button is "Complete
            // Registration", not "Next" (confirmed live, same pattern as
            // GUEST-001/002/003 etc. in New Regression) — the loop above only
            // clicks Next through whatever steps precede Review.
            if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
                await register.completeRegistrationButton.click();
            }
            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 30000 });
            const isRegistered = await verifyRegistration(guestRegisterData);
            expect(isRegistered, 'Registration verification failed').toBe(true);
            const guestPersonAccountCreated = await verifyGuestPersonAccountCreated(guestRegisterData);
            expect(guestPersonAccountCreated, 'Guest Person Account creation verification failed').toBe(true);
        });

        flow.markPassed('guestRegistrationDone');
    });

    // Free registration + cancellation together cover the most basic case in
    // the system (no payment, no donation — the "hello world" path) and one
    // full small lifecycle (register -> cancel -> status flips), neither of
    // which the AllFeatures/paid flow above exercises. Cancellation reuses
    // this same registration rather than creating its own, keeping smoke
    // lean — same reasoning as reusing one event across the fee/payment
    // checks above instead of registering twice.
    test('[Smoke] Free event registration completes with no payment required', async ({ page }) => {
        const eventId = await ensureSummitEventReady(freeEventSmokeData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${freeEventSmokeData?.EventName}" — event was not created/verified`).toBeTruthy();

        await cancelExistingRegistrationIfPresent(freeEventSmokeData);
        await reactivateSummitEvent(freeEventSmokeData?.EventName);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, freeEventSmokeData);

        await test.step('Open the registration page and fill in attendee details', async () => {
            await verifyEventAvailabilityAndDate(page, register, freeEventSmokeData);
            await openRegistrationForm(page, register);
            await register.firstName.fill(String(freeEventSmokeData?.FirstName));
            await register.lastName.fill(String(freeEventSmokeData?.LastName));
            await register.email.fill(String(freeEventSmokeData?.Email));
            await completeYourInformationStep(register, freeEventSmokeData);
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }
        });

        await test.step('Complete registration with no payment required', async () => {
            await register.donationAmount.click();
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, freeEventSmokeData);
            await expect(register.paymentStep, 'Billing should never appear for a free event').not.toBeVisible();
            await register.completeRegistrationButton.click();
        });

        await test.step('Confirm the registration succeeded', async () => {
            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            expect(await verifyRegistration(freeEventSmokeData), 'Registration verification failed').toBe(true);
        });

        flow.markPassed('freeRegistrationDone');
    });

    test('[Smoke] A registration can be cancelled and reflects Cancelled status', async ({ page, context }) => {
        test.skip(!flow.hasPassed('freeRegistrationDone'), 'Skipping: Free event registration did not pass');
        // Same headroom bump as CANC-001-003 — verifyRegistrationCancelled's
        // own dedicated poll budget (150s) plus the steps above it can exceed
        // the default 120s project timeout.
        test.setTimeout(300_000);

        const summitSF = new summitEventSF(page, freeEventSmokeData);

        await test.step('Log in to Salesforce as admin', async () => {
            await loginSF(page);
            await page.waitForLoadState('domcontentloaded');
        });

        let newPage: import('@playwright/test').Page;
        let summitCancel: summitEventSF;

        await test.step("Navigate directly to the attendee's own registration record", async () => {
            const accessToken = await getSFAccessToken();
            const email = freeEventSmokeData!.Email.trim().toLowerCase();
            const [registration] = await runSOQL(
                `SELECT Id FROM Summit_Events_Registration__c
                 WHERE Registrant_Email__c = '${email}'
                   AND Registrant_First_Name__c = '${freeEventSmokeData!.FirstName.trim()}'
                   AND Registrant_Last_Name__c = '${freeEventSmokeData!.LastName.trim()}'
                 ORDER BY CreatedDate DESC
                 LIMIT 1`,
                accessToken
            );
            expect(registration, `Could not find the Summit_Events_Registration__c record for ${email}`).toBeTruthy();

            await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events_Registration__c/${registration.Id}/view`);
            await page.waitForLoadState('domcontentloaded');
        });

        await test.step('Open the Experience Cancel Link and complete the cancellation', async () => {
            [newPage] = await Promise.all([
                context.waitForEvent('page'),
                summitSF.cancelRegistrationLink.click(),
            ]);

            summitCancel = new summitEventSF(newPage, freeEventSmokeData);
            await newPage.waitForLoadState('domcontentloaded');
            await summitCancel.cancelRegistrationButton.click();
            await newPage.waitForLoadState('domcontentloaded');
            await expect(summitCancel.cancelConfirmationtext).toBeVisible({ timeout: 15000 });
            await newPage.close();
        });

        await test.step('Verify the registration status is updated to Cancelled', async () => {
            const isCancelled = await verifyRegistrationCancelled(freeEventSmokeData);
            expect(isCancelled, 'Registration record Status__c was not updated to "Cancelled"').toBe(true);
        });
    });

    // Multi-Level is a structurally different registration flow (an instance
    // picker instead of a linear wizard) and is otherwise completely
    // unrepresented in smoke — trimmed to a single instance to keep it fast.
    test('[Smoke] Multi-Level event: an instance can be selected and registered', async ({ page }) => {
        const eventId = await ensureSummitEventReady(MULTI_LEVEL_EVENT);
        expect(eventId, `ensureSummitEventReady returned no Id for "${MULTI_LEVEL_EVENT}" — event was not created/verified`).toBeTruthy();

        const data = { EventName: MULTI_LEVEL_EVENT, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_smoke@bu.edu') };
        await cancelExistingRegistrationIfPresent(data);
        await reactivateSummitEvent(MULTI_LEVEL_EVENT);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, data);

        await test.step('Open the Multi-Level registration form', async () => {
            await verifyEventAvailabilityAndDate(page, register, data);
            await openMultiLevelRegistrationForm(page, register);
        });

        await test.step('Select an instance and complete attendee details', async () => {
            await selectMultiLevelInstances(register, [MULTI_LEVEL_INSTANCE]);
            await completeMultiLevelYourInformationStep(register, data);
        });

        await test.step('Pay and confirm registration', async () => {
            await register.nextButton.click();
            await register.paymentDue.waitFor({ state: 'visible', timeout: 20000 });
            await register.cardNumber.fill('4242424242424242');
            await register.expiryDate.fill('12/30');
            await register.cvc.fill('423');
            if (await register.postalCode.isVisible().catch(() => false)) {
                await register.postalCode.fill('02215');
            }
            await clickPayButtonWithRetry(page, register);
            await handleAlreadyRegisteredError(page, register, data);
            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
        });
    });

});
