import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  openRegistrationForm,
  completeYourInformationStep,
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

  // Scoped to the step-navigation indicator and the event-name breadcrumb,
  // the two elements this suite already has confirmed, reliable locators for
  // (see UEP-SUMMIT-86/90/91). Header and Footer have no locators anywhere in
  // this suite yet (confirmed: no header/footer matches in
  // summitRegistrationPage.ts) — extending this test to them needs a live
  // inspection pass first rather than a guessed selector.
  test('[UEP-SUMMIT-88] Verify step navigation and event name stay consistently displayed across registration steps', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(registerData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openRegistrationForm(page, register);

    const breadcrumb = page.getByRole('navigation', { name: 'Event breadcrumb' });

    await expect(register.stepLabels.first(), 'Step navigation should be visible on "Your Information"').toBeVisible();
    await expect(register.activeStepLabel, 'Step navigation should show "Your Information" as active').toHaveText('Your Information');
    await expect(breadcrumb, 'Event name missing from breadcrumb on "Your Information"').toContainText(registerData.EventName);

    await register.firstName.fill(String(registerData.FirstName));
    await register.lastName.fill(String(registerData.LastName));
    await register.email.fill(String(registerData.Email));
    await completeYourInformationStep(register, registerData);

    await expect(register.stepLabels.first(), 'Step navigation should still be visible on the next step').toBeVisible();
    await expect(breadcrumb, 'Event name missing from breadcrumb on the next step').toContainText(registerData.EventName);

    await register.backButton.click();
    await register.yourInformationStepActive.waitFor({ state: 'visible', timeout: 15000 });

    await expect(register.activeStepLabel, 'Step navigation should return to "Your Information" active after Back').toHaveText('Your Information');
    await expect(breadcrumb, 'Event name missing from breadcrumb after navigating Back').toContainText(registerData.EventName);
  });

});
