import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, verifyNoPaymentCreatedOnFailedPayment, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
// Declined-payment needs a Payment page to actually reach — reuse the "PaidEvent" row
// ("Paid Event Automation"), same as summit_2_SimplePaidEvent.spec.ts / summit_7_CardValidation.spec.ts.
const registerData = testDataRows.find(row => row.Type?.trim() === 'PaidEvent');

const flow = createFlowState('summitDeclinedPaymentFlowState.json');

test.describe('Summit Event Registration - declined payment', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('Summit Event needs to be created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        flow.markPassed('eventCreated');
    });

    test('Declined card must not create a Summit Events Payment record', async ({ page }) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);

        await test.step('Navigate to Event', async () => {

            await reactivateSummitEvent(registerData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);

        });

        await test.step('Fill attendee details', async () => {

            await register.firstName.fill(String(registerData.FirstName));
            await register.lastName.fill(String(registerData.LastName));
            await register.email.fill(String(registerData.Email));
            await completeYourInformationStep(register, registerData);

            // Tickets isn't always the next step for every event type (see
            // passTicketsStep's own comment) — only click through it if it's
            // actually what we landed on.
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }

            await register.otherDonation.click();
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, registerData);

        });

        await test.step('Submit a declined test card', async () => {

            await expect(register.paymentStep).toBeVisible();
            await page.mouse.wheel(0, 300);
            await register.cardNumber.scrollIntoViewIfNeeded();
            await register.cardNumber.click();
            await register.cardNumber.fill('4000 0000 0000 0002'); // Stripe test card: always declined
            await register.expiryDate.fill('12/30');
            await register.cvc.fill('123');

            // 2026-10 wizard redesign: Billing's card entry no longer ends in
            // its own "Pay $..." button — it now requires "Continue to
            // Review" first (see clickPayButtonWithRetry's own comment). This
            // card is valid-format (only processor-declined), so it clears
            // that step fine.
            const continueToReview = page.locator("//button[normalize-space()='Continue to Review']");
            if (await continueToReview.isVisible().catch(() => false)) {
                await continueToReview.click();
                await page.waitForTimeout(1000);
            }
            await expect(register.payButton, 'Pay button never became enabled').toBeEnabled({ timeout: 15000 });

            // Stripe's billing Country auto-defaults from network geolocation and
            // only some countries (e.g. United States) require a ZIP — left
            // unhandled, a CI runner resolving to "United States" would block
            // submission on "ZIP code is invalid" before the card is ever sent
            // for a decline decision, same root cause fixed in
            // clickPayButtonWithRetry. Pin it explicitly here too since this test
            // drives its own submit/retry logic instead of using that helper.
            // The new unified Payment Element doesn't render this field at all
            // (confirmed in clickPayButtonWithRetry) — only act on it if present.
            if (await register.billingCountry.isVisible().catch(() => false)) {
                await register.billingCountry.selectOption({ label: 'United States' });
                await register.postalCode.fill('02215');
            }
            await register.payButton.click();
            // isVisible({timeout}) is deprecated/ignored in this Playwright version —
            // it checks the DOM instantly instead of waiting, so this always saw
            // "not visible" and clicked Pay a redundant second time even when the
            // decline banner would have shown up fine. waitFor() genuinely polls.
            const declinedErrorShown = await register.paymentDeclinedError
                .waitFor({ state: 'visible', timeout: 30000 })
                .then(() => true)
                .catch(() => false);
            if (!declinedErrorShown) {
                console.log("Payment declined error not visible, waiting for 5 seconds and checking again");
                await page.waitForTimeout(5000);
                await register.payButton.click();
            }
            await expect(register.paymentDeclinedError).toBeVisible({ timeout: 30000 });
            await expect(register.eventConfirmationMessage).not.toBeVisible();

        });

        await test.step('Verify no Summit Events Payment record was created', async () => {

            const noPaymentCreated = await verifyNoPaymentCreatedOnFailedPayment(registerData);
            expect(noPaymentCreated, 'A Payment record should not exist for a declined payment').toBe(true);

        });

    });

});
