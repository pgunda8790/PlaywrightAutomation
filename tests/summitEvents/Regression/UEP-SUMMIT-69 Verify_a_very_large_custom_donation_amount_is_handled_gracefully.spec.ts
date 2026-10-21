import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, verifyRegistration, verifySummitEventFeeAndPayment, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, clickPayButtonWithRetry, getSummitRegistrationRows, makeUniqueEmail } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const baseRegisterData = testDataRows.find(row => row.Type?.trim() === 'PaidAndDonationCustomAmount');

const CUSTOM_DONATION_AMOUNT = '999999';

const registerData = baseRegisterData?.Email
    ? { ...baseRegisterData, Email: makeUniqueEmail(baseRegisterData.Email) }
    : baseRegisterData;

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('[UEP-SUMMIT-69] Verify that a very large custom donation amount is handled gracefully', async ({ page }) => {

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);

        await test.step('Navigate to Event', async () => {

            await reactivateSummitEvent(registerData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await register.eventCard.scrollIntoViewIfNeeded();
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);

        });

        await test.step('Fill all the attendee details', async () => {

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

        });

        await test.step(`Select Other and enter a large custom donation amount of $${CUSTOM_DONATION_AMOUNT}`, async () => {

            await register.otherDonation.click();
            await expect(register.customDonationInput).toBeVisible();
            await register.customDonationInput.fill(CUSTOM_DONATION_AMOUNT);
            await register.nextButton.click();

        });

        await test.step('[UEP-SUMMIT-69] Verify the Payment Page reflects the large custom donation amount', async () => {

            await handleAlreadyRegisteredError(page, register, registerData);
            await expect(register.paymentStep).toBeVisible();
            await expect(register.paymentoptionalDonation).toHaveText(new RegExp(`^\\$${CUSTOM_DONATION_AMOUNT}(\\.00)?$`));

            const eventFeeVal = parseFloat((await register.paymentEventFee.innerText()).replace(/[^0-9.]/g, ''));
            const additionalEventFeeVal = parseFloat((await register.paymentAdditionalEventFee.innerText()).replace(/[^0-9.]/g, ''));
            const totalCostVal = parseFloat((await register.paymenttotal.innerText()).replace(/[^0-9.]/g, ''));
            const expectedTotal = eventFeeVal + additionalEventFeeVal + parseFloat(CUSTOM_DONATION_AMOUNT);

            expect(
                totalCostVal,
                `Payment total ($${totalCostVal}) must equal Event Fee ($${eventFeeVal}) + Additional Fee ($${additionalEventFeeVal}) + large donation ($${CUSTOM_DONATION_AMOUNT}) = $${expectedTotal}`
            ).toBeCloseTo(expectedTotal, 2);

        });

        await test.step('Fill the card details and submit payment', async () => {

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

        await test.step('[UEP-SUMMIT-69] Verify registration completes successfully despite the large donation amount', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'Registration verification failed').toBe(true);

            const feeAndPaymentCreated = await verifySummitEventFeeAndPayment(registerData);
            expect(feeAndPaymentCreated, 'Summit Events Fee/Payment verification failed').toBe(true);

        });

    });
});
