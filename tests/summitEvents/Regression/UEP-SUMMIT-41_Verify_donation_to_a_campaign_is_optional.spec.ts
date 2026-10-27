import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, verifyRegistration, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'FreeEventWithDonation');

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('[UEP-SUMMIT-01] Summit Event needs to  created', async () => {
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('[UEP-SUMMIT-41] Verify donation to a campaign is optional', async ({ page }) => {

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

        await test.step('Proceed without selecting a donation fund/campaign or amount', async () => {

            await expect(register.donationAmount).toBeVisible();
            await register.nextButton.click();

        });

        await test.step('[UEP-SUMMIT-41] Verify no donation-related validation error blocks the registration', async () => {

            await expect(register.fieldValidationError).not.toBeVisible();
            await handleAlreadyRegisteredError(page, register, registerData);

        });

        await test.step('[UEP-SUMMIT-41] Verify the registration completes successfully with no donation selected', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            await expect(register.paymentoptionalDonation).not.toBeVisible();
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'Registration verification failed').toBe(true);

        });

    });
});
