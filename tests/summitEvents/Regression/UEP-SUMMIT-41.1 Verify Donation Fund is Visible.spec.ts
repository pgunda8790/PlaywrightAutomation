import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'PaidEvent');

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('[UEP-SUMMIT-01] Summit Event needs to created', async () => {
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('[UEP-SUMMIT-41 Scenario 2] Verify Donation Fund', async ({ page }) => {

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

        await test.step('[UEP-SUMMIT-41 Scenario 2] Verify Donation Fund is visible', async () => {

            // "Paid Event Automation" has exactly 1 donation allocation
            // (Child Support), so "Donation Fund" renders as a plain label +
            // static value here, not the interactive combobox multi-allocation
            // events (e.g. All Features Event Automation) show — see
            // donationFundLabel's own comment. Checking the label text is
            // correct for either variant.
            const isDonationFundVisible = await register.donationFundLabel.isVisible().catch(() => false);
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
