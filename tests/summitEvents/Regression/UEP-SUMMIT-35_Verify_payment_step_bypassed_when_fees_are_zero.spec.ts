import { test, expect } from '@playwright/test';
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
  clickPayButtonWithRetry,
  getSummitRegistrationRows,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const freeRegisterData = (() => {
  const row = getSummitRegistrationRows().find((r) => r.Type?.trim() === 'FreeEvent')!;
  return { ...row, Email: makeUniqueEmail(row.Email) };
})();
const paidRegisterData = (() => {
  const row = getSummitRegistrationRows().find((r) => r.Type?.trim() === 'PaidEvent')!;
  return { ...row, Email: makeUniqueEmail(row.Email) };
})();

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(freeRegisterData?.EventName);
    await markSummitEventDraft(paidRegisterData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Events need to be created', async () => {
    await ensureSummitEventReady(freeRegisterData?.EventName);
    await ensureSummitEventReady(paidRegisterData?.EventName);
  });

  // Review screen confirmed live 2026-11-03 (screenshot): a free registration
  // with no donation shows "ORDER TOTAL ... Total $0.00" and a "Complete
  // registration" button, with no Billing/card-entry step ever appearing
  // beforehand. Scoped to that confirmed shape — the $0 case only. The >$0
  // case is covered by every existing paid-event test already going through
  // Billing before completing (summit_2/3/etc.), so this adds it as an
  // explicit, named assertion rather than new behavior.
  test('[UEP-SUMMIT-35] Verify Billing is skipped when fees are $0 and shown when fees are greater than $0', async ({ page }) => {

    await test.step('Free event: register with no donation, verify Billing never appears, Review shows $0.00', async () => {
      await cancelExistingRegistrationIfPresent(freeRegisterData);
      await reactivateSummitEvent(freeRegisterData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, freeRegisterData);
      await verifyEventAvailabilityAndDate(page, register, freeRegisterData);
      await openRegistrationForm(page, register);

      await register.firstName.fill(String(freeRegisterData.FirstName));
      await register.lastName.fill(String(freeRegisterData.LastName));
      await register.email.fill(String(freeRegisterData.Email));
      await completeYourInformationStep(register, freeRegisterData);

      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }

      // Decline the donation (skip it) — this is the FreeEvent fixture, no
      // other fees apply, so total due should be exactly $0.
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, freeRegisterData);

      await expect(register.paymentStep, 'Billing/payment step should never appear when total fees are $0').not.toBeVisible();
      await expect(register.completeRegistrationButton, '"Complete registration" should be available directly from Review when fees are $0').toBeVisible();

      const reviewText = await page.locator('main').innerText();
      expect(reviewText, 'Review screen should show a $0.00 total when no fees apply').toContain('$0.00');

      await register.completeRegistrationButton.click();
      await expect(register.eventConfirmationMessage, 'Registration should complete directly without a payment step').toBeVisible({ timeout: 15000 });
      const isRegistered = await verifyRegistration(freeRegisterData);
      expect(isRegistered, 'Free registration verification failed').toBe(true);
    });

    await test.step('Paid event: verify Billing appears before registration can complete when fees are greater than $0', async () => {
      await cancelExistingRegistrationIfPresent(paidRegisterData);
      await reactivateSummitEvent(paidRegisterData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, paidRegisterData);
      await verifyEventAvailabilityAndDate(page, register, paidRegisterData);
      await openRegistrationForm(page, register);

      await register.firstName.fill(String(paidRegisterData.FirstName));
      await register.lastName.fill(String(paidRegisterData.LastName));
      await register.email.fill(String(paidRegisterData.Email));
      await completeYourInformationStep(register, paidRegisterData);

      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }

      await register.otherDonation.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, paidRegisterData);

      await expect(register.paymentStep, 'Billing/payment step should be shown when fees are greater than $0').toBeVisible();
      await expect(register.completeRegistrationButton, '"Complete registration" should not be reachable before Billing when fees are greater than $0').not.toBeVisible();

      await page.mouse.wheel(0, 300);
      await register.cardNumber.scrollIntoViewIfNeeded();
      await register.cardNumber.click();
      await register.cardNumber.fill(paidRegisterData.cardNumber);
      await register.expiryDate.fill(paidRegisterData.expiryDate);
      await register.cvc.fill(String(paidRegisterData.cvc));
      await clickPayButtonWithRetry(page, register);

      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      const isRegistered = await verifyRegistration(paidRegisterData);
      expect(isRegistered, 'Paid registration verification failed').toBe(true);
    });
  });

});
