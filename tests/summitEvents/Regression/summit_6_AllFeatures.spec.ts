import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, verifyRegistration,cancelRegistration,clickRequiredEvent,appointmentSelection,addGuests,selectGuestCount,verifyPersonAccountCreatedOrTagged,checkPersonAccountExists, verifySummitEventFeeAndPayment, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, selectNetworkingFormat, handleAlreadyRegisteredError, clickPayButtonWithRetry, getSummitRegistrationRows} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, ensureEventAppointments, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { loginSF } from '../../../utils/auth';
import { summitEventSF} from '../../../pages/summitEvents/summitEventPage';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type === 'allEventFeatures');

const flow = createFlowState('summitAllFeaturesFlowState.json');

test.describe('Summit Event Registration', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        await ensureEventAppointments(eventId!);
        flow.markPassed('eventCreated');
    });

    test('[UEP-SUMMIT-63][UEP-SUMMIT-68][UEP-SUMMIT-70][UEP-SUMMIT-76]Registering for Summit', async ({ page }) => {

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
            //await selectNetworkingFormat(page, register);
            await completeYourInformationStep(register, registerData);

            // Tickets isn't always the next step for every event type (see
            // passTicketsStep's own comment) — only click through it if it's
            // actually what we landed on.
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }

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

        await test.step('Verify the Person Account Creation or tagged',async()=>{
            const accountCreatedOrTagged = await verifyPersonAccountCreatedOrTagged(registerData,accountExistedBefore,existingAccountId);
            expect(accountCreatedOrTagged, 'Person Account creation/tagging verification failed').toBe(true);

        });

        // No guest Contact/Person Account check here — this event's guest
        // questions collect no email, and per-scenario decision (2026-09-29)
        // that validation now only runs in
        // summit_11_GuestPersonAccountValidation.spec.ts, which exercises
        // both the complete- and incomplete-guest cases directly. The
        // dedicated summit_6_AllFeatures_GuestContactCreated.spec.ts that
        // used to carry this check for this event was removed.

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

        await test.step('Verify related-list panels display on the event record', async () => {

            // cancelRegistration() clicks into the Registration's own record
            // to cancel it, so we're currently on that page, not the parent
            // Event's — navigate back via its "Event" field link before
            // checking the event's related-list panels below.
            await summitSF.eventLinkOnRegistration.click();
            await page.waitForLoadState('domcontentloaded');
            await page.waitForTimeout(3000);

            // Related-list cards further down the page (Appointment Types,
            // Registrations) mount lazily as they near the viewport — same
            // reason getEVRLinkByName has to scroll before its target becomes
            // visible. Move the cursor into the content area first (wheel
            // dispatches at the cursor position, which defaults to (0,0) —
            // inside the fixed global header, not the scrollable page).
            const viewport = page.viewportSize();
            if (viewport) {
                await page.mouse.move(viewport.width / 2, viewport.height / 2);
            }
            await page.mouse.wheel(0, 800);
            // Cards' counts populate a beat after the cards themselves become
            // visible (observed: a card can render its header with no count
            // yet, e.g. "Summit Events Session Types" with no "(3)"), so the
            // toContainText checks below get a generous explicit timeout on
            // top of this settle wait rather than relying on either alone.
            await page.waitForTimeout(3000);

            // Appointment Types is fixed, idempotent config for this event
            // (ensureEventAppointments always leaves exactly 3, matched by
            // exact name), so an exact count is safe to assert there.
            // Instances and Registrations both accumulate outside that
            // guarantee — checkSummitEventInstanceExists only ever looks at
            // the latest one, so extra instances (manual duplicates, past
            // runs, etc.) can pile up unnoticed — so only presence is
            // checked there, not an exact count.
            // Questions used to be a safe exact-count case too (idempotent
            // GUEST_QUESTIONS, always exactly 3), but a 4th entry ("Guest
            // Email") was added to GUEST_QUESTIONS in
            // summitEventSetupHelper.ts on 2026-09-29 for
            // summit_11_GuestPersonAccountValidation, and ensureGuestQuestions()
            // applies it to every guest-enabled event, this one included —
            // not just summit_11's. Salesforce's related-list card header
            // caps its displayed count at the preview-fetch threshold (3)
            // and shows "3+" for anything beyond rather than the true
            // number — confirmed live: with 4 real questions the header
            // reads "Summit Events Questions(3+)", not "(4)". So Questions
            // now needs the same presence-only treatment as
            // Instances/Registrations rather than an exact count, since the
            // real count is no longer reliably visible in this header once
            // over threshold.
            // Whitespace before the count varies by org (e.g. ueptest renders
            // "Types(3)" with no space, vs "Types (3)" elsewhere) — match
            // either with \s*.
            await expect(summitSF.summitEventsInstancesPanel).toBeVisible();
            await expect(summitSF.summitEventsQuestionsPanel).toBeVisible();
            await expect(summitSF.summitEventsSessionTypesPanel).toContainText(/Summit Events Session Types\s*\(3\)/, { timeout: 20000 });
            await expect(summitSF.summitEventsRegistrationsPanel).toBeVisible();

        });

    });

    test('[UEP-SUMMIT-02] [UEP-SUMMIT-04][UEP-SUMMIT-79] Summit Questions Visibility for Guests', async ({ page }) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await checkPersonAccountExists(registerData);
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
            //await selectNetworkingFormat(page, register);
            await completeYourInformationStep(register, registerData);

            // Tickets isn't always the next step for every event type (see
            // passTicketsStep's own comment) — only click through it if it's
            // actually what we landed on.
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }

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

        await test.step('[UEP-SUMMIT-02] Guest Registration Screen - Summit Questions Visibility', async () => {
            await expect(register.guestStep).toBeVisible();
            await page.waitForLoadState('domcontentloaded');
            await register.noOfGuests.click();

            const guestCount = Number(registerData.GuestCount) || (registerData.GuestDetails?.split('|').length ?? 0);
            expect(guestCount, 'Test data must define GuestCount or GuestDetails to validate guest question visibility').toBeGreaterThan(0);

            await selectGuestCount(page, guestCount);

            for (let i = 1; i <= guestCount; i++) {
                const guestCard = page.locator(`//h4[text()='Guest ${i}']/ancestor::div[@class='se-guest-card']`);
                await expect(guestCard, `Guest ${i} card should be visible`).toBeVisible();
                await expect(guestCard.locator("//label[normalize-space(text())='First Name']"), `Guest ${i} "First Name" question should be visible`).toBeVisible();
                await expect(guestCard.locator("//label[normalize-space(text())='Last Name']"), `Guest ${i} "Last Name" question should be visible`).toBeVisible();

                const relationshipButton = guestCard.locator(`//button[@aria-label='Relationship to registrant']`);
                await expect(relationshipButton, `Guest ${i} "Relationship to registrant" question should be visible`).toBeVisible();
                await expect(relationshipButton, `Guest ${i} "Relationship to registrant" question should be required`).toHaveAttribute('aria-required', 'true');
            }

            await addGuests(page,registerData);
            await register.nextButton.click();

        });

    });

});