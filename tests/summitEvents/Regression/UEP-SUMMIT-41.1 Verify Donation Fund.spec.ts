import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'PaidEvent');

test.describe('Summit Event Registration for various types', () => {

    test('[UEP-SUMMIT-01] Summit Event needs to  created', async () => {
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('[UEP-SUMMIT-41 Scenario 2] Verify Donation Fund', async ({ page }) => {

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('networkidle');

        const register = new summitRegistrationPage(page, registerData);

        await test.step('Navigate to Event', async () => {

            await expect(register.loginLink).toBeVisible({ timeout: 15000 });
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await register.registerButton.scrollIntoViewIfNeeded();
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await register.registerButton.click();

        });

        await test.step('Fill all the attendee details', async () => {

            await register.firstName.fill(String(registerData.FirstName));
            await register.lastName.fill(String(registerData.LastName));
            await register.email.fill(String(registerData.Email));

        });

        await test.step('[UEP-SUMMIT-41 Scenario 2] Verify Donation Fund is visible', async () => {

            const isDonationFundVisible = await register.donationDropdown.isVisible().catch(() => false);
            if (!isDonationFundVisible) {
                throw new Error('Donation Fund field is not visible on the registration form');
            }

            const isChildSupportVisible = await register.childSupportAllocation.isVisible().catch(() => false);
            if (!isChildSupportVisible) {
                throw new Error('Child Support donation allocation is not visible in the Donation Fund field');
            }

        });

        // Donation Fund confirmed visible — stop here, do not proceed to
        // donation amount / payment / registration.
    });
});
