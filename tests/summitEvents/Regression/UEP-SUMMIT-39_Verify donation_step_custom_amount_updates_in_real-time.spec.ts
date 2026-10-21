import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'PaidAndDonationCustomAmount');

const CUSTOM_DONATION_AMOUNT = '40';

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('[UEP-SUMMIT-39] Verify donation step custom amount updates in real-time', async ({ page }) => {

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

        await test.step('Verify suggested donation amounts and the Other option are displayed', async () => {

            await expect(page.locator("//button[contains(@class,'se-btn se-donation-amt') and text()='$10']")).toBeVisible();
            await expect(page.locator("//button[contains(@class,'se-btn se-donation-amt') and text()='$20']")).toBeVisible();
            await expect(page.locator("//button[contains(@class,'se-btn se-donation-amt') and text()='$30']")).toBeVisible();
            await expect(register.otherDonation).toBeVisible();

        });

        await test.step(`Select Other and enter a custom donation amount of $${CUSTOM_DONATION_AMOUNT}`, async () => {

            await register.otherDonation.click();
            await expect(register.customDonationInput).toBeVisible();
            await register.customDonationInput.fill(CUSTOM_DONATION_AMOUNT);
            await register.nextButton.click();

        });

        await test.step('[UEP-SUMMIT-39] Verify the Payment Page reflects the custom donation amount', async () => {

            await handleAlreadyRegisteredError(page, register, registerData);
            await expect(register.paymentStep).toBeVisible();
            await expect(register.paymentoptionalDonation).toHaveText(new RegExp(`^\\$${CUSTOM_DONATION_AMOUNT}(\\.00)?$`));

        });

        await test.step('Verify the Other donation selection and custom amount are retained after navigating back', async () => {

            await register.backButton.click();
            await expect(register.otherDonation).toHaveClass(/se-donation-amt_selected/);
            await expect(register.customDonationInput).toHaveValue(CUSTOM_DONATION_AMOUNT);

        });

        // Donation selection confirmed retained on back-navigation — stop here,
        // do not proceed to card details / payment / registration.
    });
});
