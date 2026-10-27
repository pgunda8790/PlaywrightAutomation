import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'PaidEventNoDonation');

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('Summit Event needs to  created', async () => {
        // Same field values as the Simple Paid Event, except
        // Display_Optional_Donation__c = FALSE. ensureSummitEventReady()
        // creates "Paid Event No Donation Automation" if it doesn't exist yet,
        // or reconciles it if it does — either way, the Donation Allocation
        // setup is skipped since it's gated behind that flag.
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('Verify donation step is skipped automatically when donations are not configured for the event', async ({ page }) => {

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

        await test.step('Verify no donation-related fields are shown', async () => {

            if (await register.donationCommunity.isVisible().catch(() => false)) {
                throw new Error('Donation Fund field is visible even though Display_Optional_Donation__c is disabled for this event');
            }
            if (await register.donationDropdown.isVisible().catch(() => false)) {
                throw new Error('Donation Dropdown is visible even though Display_Optional_Donation__c is disabled for this event');
            }
            if (await register.donationAmount.isVisible().catch(() => false)) {
                throw new Error('Donation Amount buttons are visible even though Display_Optional_Donation__c is disabled for this event');
            }
            if (await register.otherDonation.isVisible().catch(() => false)) {
                throw new Error('Donation "Other" option is visible even though Display_Optional_Donation__c is disabled for this event');
            }

            // "Skipped automatically" can mean the step never renders at all —
            // the wizard may already have advanced straight to Payment with no
            // Donation screen (and so no Next button) to click past.
            if (await register.nextButton.isVisible().catch(() => false)) {
                await register.nextButton.click();
            }

        });

        await test.step('Verify the donation step is skipped and Optional Donation is not shown on the Payment Page', async () => {

            await handleAlreadyRegisteredError(page, register, registerData);
            await expect(register.paymentStep).toBeVisible();
            await expect(register.paymentEventFee).toBeVisible();
            await expect(register.paymentAdditionalEventFee).toBeVisible();

            if (await register.paymentoptionalDonation.isVisible().catch(() => false)) {
                throw new Error('Optional Donation line item is visible on the Payment Page even though Display_Optional_Donation__c is disabled for this event');
            }

        });

        // Donation confirmed absent — stop here, do not proceed to card
        // details / payment / registration.

    });
});
