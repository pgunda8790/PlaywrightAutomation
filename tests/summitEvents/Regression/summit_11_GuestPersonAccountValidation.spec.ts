import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, addGuestsWithEmail, verifyRegistration, verifyGuestPersonAccountCreated, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'GuestEventWithEmail');

const flow = createFlowState('summitGuestEventWithEmailFlowState.json');

// "Guest Registration Event" is a pre-existing event (not managed by our
// ensureSummitEventReady creation-row data, since it wasn't created through
// our automation) whose Guest questions are First Name / Last Name / Guest
// Email — see summitEventSetupHelper's GUEST_QUESTIONS for the events we DO
// manage, which don't have an email question. ensureSummitEventReady is
// still called first for consistency with every other summit spec; it will
// no-op for this event's name (graceful skip, not a failure) since there's
// no matching "Summit Event Creation" row.
test.describe('Summit Event Registration for various types', () => {

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        flow.resetState();
        await ensureSummitEventReady(registerData?.EventName);
        flow.markPassed('eventChecked');
    });

    test('Summit Guest Event Registration with Guest Email — creates a Person Account for a complete guest, skips an incomplete one', async ({ page }) => {

        test.skip(!flow.hasPassed('eventChecked'), 'Skipping: Event check did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);

        await test.step('Fill Attendee Registration details', async () => {

            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);
            await register.firstName.fill(String(registerData.FirstName));
            await register.lastName.fill(String(registerData.LastName));
            await register.email.fill(String(registerData.Email));
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, registerData);

        });

        await test.step('Add one complete guest (First + Last + Email) and one incomplete guest (missing Email)', async () => {

            await expect(register.guestStep).toBeVisible();
            await addGuestsWithEmail(page, registerData);
            await register.nextButton.click();

        });

        await test.step('Verify the event confirmation', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'Registration verification failed').toBe(true);

            // Complete guest must get its own Person Account; the incomplete
            // guest must NOT create any registration record at all.
            const guestOutcomeAsExpected = await verifyGuestPersonAccountCreated(registerData);
            expect(guestOutcomeAsExpected, 'Guest Person Account creation/skip verification failed').toBe(true);
        });

    });

});
