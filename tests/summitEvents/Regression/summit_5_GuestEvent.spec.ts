import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, addGuests, verifyRegistration, verifyGuestRegistration, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, selectNetworkingFormat, handleAlreadyRegisteredError, getSummitRegistrationRows, verifyAllRequiredFieldErrors } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'GuestEvent');

const flow = createFlowState('summitGuestEventFlowState.json');

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        flow.markPassed('eventCreated');
    });

    test('[UEP-SUMMIT-36] Summit Guest Event Registration', async ({ page }) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);

        await test.step('[UEP-SUMMIT-39] Fill Attendee Registration details', async () => {

            await reactivateSummitEvent(registerData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);
            await register.firstName.fill(String(registerData.FirstName));
            await register.lastName.fill(String(registerData.LastName));
            await register.email.fill(String(registerData.Email));
            //await selectNetworkingFormat(page, register);
            await completeYourInformationStep(register, registerData);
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

            // isVisible() here is a zero-wait check — if it catches the page
            // mid-submission (before confirmation has rendered), only click
            // Next while it's actually still there; once it's gone (already
            // submitted, nothing left to click), stop and let the expect
            // below do the real, auto-retrying wait instead of hanging on a
            // Next button that will never reappear.
            while (!(await register.eventConfirmationMessage.isVisible()))
            {
             const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
             if (!nextStillThere) break;
             await register.nextButton.click();
            }
            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 30000 });
            //await expect(register.paymentoptionalDonation).not.toBeVisible();
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'Registration verification failed').toBe(true);
            // No guest Contact/Person Account check here — this guest submits
            // with no email, and per-scenario decision (2026-09-29) that
            // validation now only runs in
            // summit_11_GuestPersonAccountValidation.spec.ts, which exercises
            // both the complete- and incomplete-guest cases directly.
        });

    });

});