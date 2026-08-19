import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { addGuests, verifyRegistration, verifyGuestRegistration, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, selectNetworkingFormat, handleAlreadyRegisteredError, getSummitRegistrationRows, verifyAllRequiredFieldErrors } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'GuestEvent');

test.describe('Summit Event Registration for various types', () => {

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('[UEP-SUMMIT-36] Summit Guest Event Registration', async ({ page }) => {

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('networkidle');

        const register = new summitRegistrationPage(page, registerData);

        await test.step('[UEP-SUMMIT-39] Fill Attendee Registration details', async () => {

            await expect(register.loginLink).toBeVisible({ timeout: 15000 });
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await register.registerButton.click();
            await register.firstName.fill(String(registerData.FirstName));
            await register.lastName.fill(String(registerData.LastName));
            await register.email.fill(String(registerData.Email));
            //await selectNetworkingFormat(page, register);
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, registerData);

        });

        await test.step('[UEP-SUMMIT-04][UEP-SUMMIT-48][UEP-SUMMIT-73][UEP-SUMMIT-76] Guest step is displayed',async()=>{
        
            await expect(register.guestStep).toBeVisible();
            await register.noOfGuests.click();
            await page.waitForTimeout(1000);
            await register.totalGuests.click();
            await register.nextButton.click();
            await verifyAllRequiredFieldErrors(page);

            const guestCard = page.locator("//h4[text()='Guest 1']/ancestor::div[@class='se-guest-card']");
            const relationshipButton = guestCard.locator(`//button[@aria-label='Relationship to registrant']`);
            await expect(relationshipButton).toBeVisible();
            await expect(relationshipButton).toHaveAttribute('aria-required', 'true');

            await addGuests(page,registerData);
            await expect(relationshipButton).toContainText(String(registerData?.GuestDetails?.split(',')[3] ?? ''));

            await register.nextButton.click();


        });


        await test.step('Verify the event confirmation', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            await expect(register.paymentoptionalDonation).not.toBeVisible();
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'Registration verification failed').toBe(true);
            const isGuestRegistered = await verifyGuestRegistration(registerData);
            expect(isGuestRegistered, 'Guest registration verification failed').toBe(true);
        });

    });

});