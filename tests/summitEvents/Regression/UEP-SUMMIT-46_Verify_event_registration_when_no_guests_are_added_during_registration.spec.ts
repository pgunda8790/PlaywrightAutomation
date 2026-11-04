import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, verifyRegistration, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'GuestEvent');

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('[UEP-SUMMIT-01] Summit Event needs to  created', async () => {
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('[UEP-SUMMIT-46] Verify event registration when no guests are added during registration', async ({ page }) => {

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);

        await test.step('Fill Attendee Registration details', async () => {

            await reactivateSummitEvent(registerData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);
            await register.firstName.fill(String(registerData.FirstName));
            await register.lastName.fill(String(registerData.LastName));
            await register.email.fill(String(registerData.Email));
            await completeYourInformationStep(register, registerData);
            await expect(register.donationAmount).not.toBeVisible();
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, registerData);

        });

        await test.step('[UEP-SUMMIT-46] Guest step is displayed and no guests are selected', async () => {

            await expect(register.guestStep).toBeVisible();
            await register.nextButton.click();

            // Tickets falls right after Guests for a guest-enabled event like
            // this one (confirmed live on "Guest Event Automation" —
            // see passTicketsStep's own comment) — only click through it if
            // it's actually what we landed on.
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }

        });

        await test.step('Verify the event confirmation', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            await expect(register.paymentoptionalDonation).not.toBeVisible();
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'Registration verification failed').toBe(true);

        });

    });

});
