import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  openRegistrationForm,
  cancelExistingRegistrationIfPresent,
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

  test('[UEP-SUMMIT-67] Verify entered data is retained when navigating Next then Back', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(registerData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openRegistrationForm(page, register);

    await register.firstName.fill(String(registerData.FirstName));
    await register.lastName.fill(String(registerData.LastName));
    await register.email.fill(String(registerData.Email));

    // Not every event's "Your Information" step collects a phone number —
    // same probe completeYourInformationStep itself uses.
    const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
    if (phoneVisible) {
      await register.phone.fill(String(registerData.Phone));
    }

    await register.nextButton.click();
    await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 });

    await register.backButton.click();
    await register.yourInformationStepActive.waitFor({ state: 'visible', timeout: 15000 });

    await expect(register.firstName, 'First Name should be retained after Next then Back').toHaveValue(String(registerData.FirstName));
    await expect(register.lastName, 'Last Name should be retained after Next then Back').toHaveValue(String(registerData.LastName));
    await expect(register.email, 'Email should be retained after Next then Back').toHaveValue(String(registerData.Email));
    if (phoneVisible) {
      await expect(register.phone, 'Phone should be retained after Next then Back').toHaveValue(String(registerData.Phone));
    }
  });

});
