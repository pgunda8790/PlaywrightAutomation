import { test, expect } from '@playwright/test';
import { tag, label } from 'allure-js-commons';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  openMultiLevelRegistrationForm,
  selectMultiLevelInstances,
  completeMultiLevelYourInformationStep,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const EVENT_NAME = 'Multi-Level Event Automation';
// Matches the QA fixture for this ticket (Event Fee Overrides $100/$200).
const SELECTED_INSTANCES = ['Future Leaders Networking Session', 'Executive Leadership Workshop'];

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(EVENT_NAME);
  });

  test('[UEP-SUMMIT-01] Multi-Level Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(EVENT_NAME);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-64] Verify fee breakdown identifies which event each fee belongs to', async ({ page }) => {
    // KNOWN ISSUE: confirmed live 2026-10-28 — the Billing step's "Payment
    // Due" breakdown (and the Review step after it) shows a generic
    // "Event Fee — <Registrant Name>" line per selected instance, with no
    // instance name to tell them apart — e.g. selecting the two instances
    // below renders "Event Fee — Priya Nair $100.00" and "Event Fee — Priya
    // Nair $200.00" back to back. Matches the QA sheet's own finding
    // ("event names are not specified in the fee breakdown section", UEP-1005).
    // Note the Tickets step (one step earlier) DOES group fees under each
    // instance's own name heading correctly — this is specifically a Billing/
    // Review-step regression. Remove test.fail() once fixed.
    test.fail(true, 'Org-side: Billing/Review fee breakdown omits the instance name per line (QA-confirmed, UEP-1005)');
    await tag('known-issue');
    await label('knownIssue', 'UEP-SUMMIT-64: Billing step fee breakdown does not name which event each fee is for');

    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_summit64@bu.edu') };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openMultiLevelRegistrationForm(page, register);

    await selectMultiLevelInstances(register, SELECTED_INSTANCES);
    await completeMultiLevelYourInformationStep(register, registerData);

    // Tickets step: Next -> Billing.
    await register.nextButton.click();
    await register.paymentDue.waitFor({ state: 'visible', timeout: 20000 });

    const billingText = await page.locator('main').innerText();
    for (const instanceTitle of SELECTED_INSTANCES) {
      expect(
        billingText,
        `Billing step's fee breakdown does not mention "${instanceTitle}" anywhere:\n${billingText}`
      ).toContain(instanceTitle);
    }
  });

});
