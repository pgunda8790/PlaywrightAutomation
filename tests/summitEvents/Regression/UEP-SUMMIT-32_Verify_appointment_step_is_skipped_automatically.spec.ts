import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, cancelRegistration, checkPersonAccountExists, clickRequiredEvent, verifyPersonAccountCreatedOrTagged, verifyRegistration, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, selectNetworkingFormat, handleAlreadyRegisteredError, getSummitRegistrationRows, makeUniqueEmail } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { loginSF } from '../../../utils/auth';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'FreeEvent');

if (registerData?.Email) {
    registerData.Email = makeUniqueEmail(registerData.Email);
}

const flow = createFlowState('summitAppointmentStepSkippedFlowState.json');

let accountExistedBefore = false;
let existingAccountId: string | null = null;

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('[UEP-SUMMIT-32] Verify appointment step is skipped automatically when no slots are configured', async ({ page }) => {

        flow.resetState();
        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);
        ({ exists: accountExistedBefore, accountId: existingAccountId } = await checkPersonAccountExists(registerData));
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
            //await selectNetworkingFormat(page, register);
            await completeYourInformationStep(register, registerData);

            // Tickets isn't always the next step for every event type (see
            // passTicketsStep's own comment) — only click through it if it's
            // actually what we landed on.
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }

            await expect(register.appointmentStepNonActive).not.toBeVisible();

        });

    });
    });