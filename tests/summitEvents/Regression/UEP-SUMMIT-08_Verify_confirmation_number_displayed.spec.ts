import { test, expect } from '@playwright/test';
import { tag, label } from 'allure-js-commons';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  openRegistrationForm,
  completeYourInformationStep,
  passTicketsStep,
  verifyRegistration,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  getSummitRegistrationRows,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const baseRegisterData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;
const registerData = { ...baseRegisterData, Email: makeUniqueEmail(baseRegisterData.Email) };

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-08] Verify the confirmation page displays a confirmation number', async ({ page }) => {
    // KNOWN ISSUE: confirmed live 2026-11-04 — no confirmation number (or
    // anything resembling one) appears on the Confirmation page at all.
    // UEP-1019's own AC requires it ("Displays confirmation number... and is
    // unique"). Remove test.fail() once the Confirmation page actually shows one.
    test.fail(true, 'Org-side: no confirmation number is displayed on the Confirmation page (confirmed live 2026-11-04, UEP-1019)');
    await tag('known-issue');
    await label('knownIssue', 'UEP-SUMMIT-08: Confirmation page shows no confirmation number');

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
    await completeYourInformationStep(register, registerData);

    if (await register.ticketsStepActive.isVisible().catch(() => false)) {
      await passTicketsStep(register);
    }

    await register.donationAmount.click();
    await register.nextButton.click();
    await handleAlreadyRegisteredError(page, register, registerData);
    await register.completeRegistrationButton.click();

    await expect(register.eventConfirmationMessage, 'Confirmation page should be reached').toBeVisible({ timeout: 15000 });
    const isRegistered = await verifyRegistration(registerData);
    expect(isRegistered, 'Registration verification failed').toBe(true);

    // Expected (currently failing) behavior: some label like "Confirmation
    // Number" / "Confirmation #" with an accompanying value should appear
    // somewhere on the page.
    const confirmationText = await page.locator('main').innerText();
    expect(
      confirmationText,
      `Confirmation page should display a confirmation number, but shows:\n${confirmationText}`
    ).toMatch(/confirmation\s*(number|#|no\.)/i);
  });

});
