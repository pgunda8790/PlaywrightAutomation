import { test, expect } from '@playwright/test';
import { tag, label } from 'allure-js-commons';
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
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft, getSummitEventInstanceRows } from '../../../utils/summitHelpers/summitEventSetupHelper';

// Consolidates MLVL-001 .. MLVL-004, reusing the exact proven flows from
// UEP-SUMMIT-11/27/31/51.
const EVENT_NAME = 'Multi-Level Event Automation';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test.describe('Multi-Level Events', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(EVENT_NAME);
  });

  test('Multi-Level Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(EVENT_NAME);
    expect(eventId).toBeTruthy();
  });

  test('[MLVL-003] All available event instances display with date/time and are individually selectable', async ({ page }) => {
    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);

    await test.step('Open the Multi-Level registration form', async () => {
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
    });

    await test.step('Verify every instance displays with date/time and is selectable', async () => {
      const instanceRows = getSummitEventInstanceRows(EVENT_NAME);
      expect(instanceRows.length).toBeGreaterThan(0);

      for (const row of instanceRows) {
        const title = row.Instance_Title__c;
        const checkboxWithDate = page.getByRole('checkbox', {
          name: new RegExp(`^${escapeRegExp(title)}, \\d{1,2}/\\d{1,2}/\\d{4}, `),
        });
        await expect(checkboxWithDate, `Instance "${title}" is not shown with a date/time`).toBeVisible();
        await expect(checkboxWithDate, `Instance "${title}" checkbox is not selectable`).toBeEnabled();
      }
    });
  });

  test('[MLVL-001] A large number of instances can be selected efficiently without errors or incorrect data', async ({ page }) => {
    test.setTimeout(90000);
    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_mlvl001@bu.edu') };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);

    await test.step('Open the Multi-Level registration form', async () => {
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
    });

    const allInstanceTitles = getSummitEventInstanceRows(EVENT_NAME).map((row) => row.Instance_Title__c);
    const expectedTotal = getSummitEventInstanceRows(EVENT_NAME).reduce((sum, row) => sum + Number(row.Event_Fee_Override__c), 0);

    await test.step('Select every available instance', async () => {
      expect(allInstanceTitles.length).toBeGreaterThan(1);
      await selectMultiLevelInstances(register, allInstanceTitles);

      const continueButton = page.getByRole('button', { name: `Register for ${allInstanceTitles.length} Events` });
      await expect(continueButton, 'Continue button never reflected all selected instances').toBeVisible({ timeout: 20000 });
    });

    await test.step('Verify the running total reflects every selected instance', async () => {
      const stepText = await page.locator('main').innerText();
      expect(stepText, `Running total does not reflect all ${allInstanceTitles.length} selected instances:\n${stepText}`).toContain(`$${expectedTotal.toFixed(2)}`);
    });
  });

  // [MLVL-002] KNOWN LIVE BUG, confirmed 2026-10-28 (UEP-SUMMIT-27) — selecting
  // two time-overlapping instances is allowed with no validation.
  test('[MLVL-002] Selecting overlapping instances is restricted/blocked', async ({ page }) => {
    test.fail(true, 'Org-side: no overlap restriction enforced when selecting two time-overlapping Multi-Level instances (QA-confirmed, UEP-1020)');
    await tag('known-issue');
    await label('knownIssue', 'MLVL-002: overlapping Multi-Level instances can both be selected with no validation');

    const FIRST_INSTANCE = 'Future Leaders Networking Session';
    const OVERLAPPING_INSTANCE = 'Innovation Panel Discussion';

    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);

    await test.step('Open the Multi-Level registration form', async () => {
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
    });

    await test.step('Select two time-overlapping instances and verify the overlap is blocked', async () => {
      await register.multiLevelInstanceCheckbox(FIRST_INSTANCE).check();
      await register.multiLevelInstanceCheckbox(OVERLAPPING_INSTANCE).check();

      await expect(
        register.multiLevelInstanceCheckbox(OVERLAPPING_INSTANCE),
        'Overlapping instance should have been blocked/unchecked, but the system allowed both to stay selected'
      ).not.toBeChecked();
    });
  });

  test('[MLVL-004] A correct registration record is created per selected instance', async ({ page }) => {
    const SELECTED_INSTANCES = ['Future Leaders Networking Session', 'Executive Leadership Workshop'];
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_mlvl004@bu.edu') };

    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(EVENT_NAME);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    const { exists: accountExistedBefore } = await checkPersonAccountExists(registerData);

    await test.step('Select 2 instances and complete registrant info', async () => {
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openMultiLevelRegistrationForm(page, register);
      await selectMultiLevelInstances(register, SELECTED_INSTANCES);
      await completeMultiLevelYourInformationStep(register, registerData);
    });

    await test.step('Pay and complete registration', async () => {
      await register.nextButton.click();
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
      if (match?.accountId) {
        await deletePersonAccountById(match.accountId, `MLVL-004 (${registerData.Email})`);
      }
    }
  });

});
