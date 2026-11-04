import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  openRegistrationForm,
  cancelExistingRegistrationIfPresent,
  verifyAllRequiredFieldErrors,
  getSummitRegistrationRows,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-94] Verify Next is blocked with validation messages when required fields are left empty', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(registerData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openRegistrationForm(page, register);

    await expect(register.yourInformationStepActive, 'Should be on "Your Information" before Next is clicked').toBeVisible();

    // Click Next without filling First Name / Last Name / Email / Phone.
    await register.nextButton.click();

    await verifyAllRequiredFieldErrors(page);

    // Must not have advanced off "Your Information" with required fields empty.
    await expect(register.yourInformationStepActive, 'Should not have advanced past "Your Information" with required fields empty').toBeVisible();
  });

});
