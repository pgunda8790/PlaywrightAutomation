import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const baseRegisterData = testDataRows.find(row => row.Type?.trim() === 'PaidAndDonationEvent');

// Donation is optional — override the suggested amount to $0 so the payment
// page should carry no Optional Donation line item.
const registerData = { ...baseRegisterData, donationFeeToAdd: '0' };

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('[UEP-SUMMIT-01] Summit Event needs to  created', async () => {
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('[UEP-SUMMIT-38] Verify donation is optional', async ({ page }) => {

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

        await test.step('Add Donation as $0', async () => {

            await register.donationAmount.click();
            await register.nextButton.click();

        });

        await test.step('[UEP-SUMMIT-38] Verify Optional Donation is not displayed on the Payment Page', async () => {

            await handleAlreadyRegisteredError(page, register, registerData);
            await expect(register.paymentStep).toBeVisible();
            await expect(register.paymentEventFee).toBeVisible();
            await expect(register.paymentAdditionalEventFee).toBeVisible();
            await expect(register.paymentoptionalDonation).not.toBeVisible();

        });

        // Donation confirmed absent from the Payment Page — stop here, do not
        // proceed to card details / payment / registration.
    });
});
