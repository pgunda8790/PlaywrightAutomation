import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { cancelRegistration, checkPersonAccountExists, clickRequiredEvent, verifyPersonAccountCreatedOrTagged, verifyRegistration, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, selectNetworkingFormat, handleAlreadyRegisteredError, getSummitRegistrationRows, makeUniqueEmail } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady } from '../../../utils/summitHelpers/summitEventSetupHelper';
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

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        await ensureSummitEventReady(registerData?.EventName);
    });

    test('[UEP-SUMMIT-32] Verify appointment step is skipped automatically when no slots are configured', async ({ page }) => {

        flow.resetState();
        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('networkidle');

        const register = new summitRegistrationPage(page, registerData);
        ({ exists: accountExistedBefore, accountId: existingAccountId } = await checkPersonAccountExists(registerData));
        await test.step('Fill Attendee Registration details', async () => {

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
            await expect(register.appointmentStepNonActive).not.toBeVisible();

        });
    });
    });