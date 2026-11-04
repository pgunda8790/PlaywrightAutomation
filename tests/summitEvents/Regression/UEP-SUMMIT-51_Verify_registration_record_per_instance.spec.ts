import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  openMultiLevelRegistrationForm,
  selectMultiLevelInstances,
  completeMultiLevelYourInformationStep,
  verifyMultiLevelRegistrationRecords,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  clickPayButtonWithRetry,
  checkPersonAccountExists,
  findMatchingPersonAccount,
  deletePersonAccountById,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { createFlowState } from '../../../utils/flowStateManager';

const EVENT_NAME = 'Multi-Level Event Automation';
const SELECTED_INSTANCES = ['Future Leaders Networking Session', 'Executive Leadership Workshop'];

const registerData = {
  EventName: EVENT_NAME,
  FirstName: 'Priya',
  LastName: 'Nair',
  Email: '',
};

const flow = createFlowState('summitMultiLevelEventFlowState.json');

let accountExistedBefore = false;
let createdAccountId: string | null = null;

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(EVENT_NAME);
  });

  test('[UEP-SUMMIT-01] Multi-Level Summit Event needs to be created', async ({}, testInfo) => {
    if (testInfo.retry === 0) {
      flow.resetState();
      registerData.Email = makeUniqueEmail('priyanair_summit51@bu.edu');
      flow.setValue('registrationEmail', registerData.Email);
    } else {
      registerData.Email = String(flow.getValue('registrationEmail'));
    }

    const eventId = await ensureSummitEventReady(EVENT_NAME);
    expect(eventId).toBeTruthy();
    flow.markPassed('eventCreated');
  });

  test('[UEP-SUMMIT-51] Complete a Multi-Level registration and verify one record per selected instance', async ({ page }) => {
    test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(EVENT_NAME);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    ({ exists: accountExistedBefore } = await checkPersonAccountExists(registerData));

    await test.step('Select 2 instances and complete registrant info', async () => {
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
      await selectMultiLevelInstances(register, SELECTED_INSTANCES);
      await completeMultiLevelYourInformationStep(register, registerData);
    });

    await test.step('Pay and complete registration', async () => {
      await register.nextButton.click(); // Tickets -> Billing
      await register.paymentDue.waitFor({ state: 'visible', timeout: 20000 });
      await register.cardNumber.fill('4242424242424242');
      await register.expiryDate.fill('12/30');
      await register.cvc.fill('423');
      if (await register.postalCode.isVisible().catch(() => false)) {
        await register.postalCode.fill('02215');
      }
      await clickPayButtonWithRetry(page, register);
      await handleAlreadyRegisteredError(page, register, registerData);
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
    });

    const recordsOk = await verifyMultiLevelRegistrationRecords(registerData, SELECTED_INSTANCES.length);
    expect(recordsOk, `Expected one "Registered" record per selected instance (${SELECTED_INSTANCES.length})`).toBe(true);

    if (!accountExistedBefore) {
      const match = await findMatchingPersonAccount(registerData);
      createdAccountId = match?.accountId ?? null;
    }

    flow.markPassed('registrationCompleted');
  });

  test('Cleanup: delete the dynamically-created Person Account', async () => {
    test.skip(!flow.hasPassed('registrationCompleted'), 'Skipping: registration did not complete');
    test.skip(!createdAccountId, 'Skipping: no dynamically-created Person Account Id was captured — nothing to delete');

    await deletePersonAccountById(createdAccountId, `UEP-SUMMIT-51 (${registerData.Email})`);
  });

});
