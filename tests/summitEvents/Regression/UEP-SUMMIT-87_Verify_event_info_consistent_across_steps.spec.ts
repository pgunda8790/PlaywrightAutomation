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
const SELECTED_INSTANCE = 'Future Leaders Networking Session';

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(EVENT_NAME);
  });

  test('[UEP-SUMMIT-01] Multi-Level Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(EVENT_NAME);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-87] Verify event date/time stay visible on every registration step', async ({ page }) => {
    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_summit87@bu.edu') };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openMultiLevelRegistrationForm(page, register);

    // The event name persists in the "Event breadcrumb" navigation on every
    // step (confirmed live 2026-10-28) — that part is correct, assert it
    // normally (not a known issue).
    const breadcrumb = page.getByRole('navigation', { name: 'Event breadcrumb' });
    await expect(breadcrumb, 'Event name missing from breadcrumb on step 1 (Your Information)').toContainText(EVENT_NAME);

    // Pull the real rendered date straight from the instance checkbox's own
    // text — avoids hand-computing the UI's date format and ties the
    // assertion to backend truth, same spirit as verifyEventAvailabilityAndDate.
    const checkboxText = await register.multiLevelInstanceCheckbox(SELECTED_INSTANCE).innerText();
    const dateMatch = checkboxText.match(/\d{1,2}\/\d{1,2}\/\d{4}/);
    expect(dateMatch, `Could not find a date in instance checkbox text: "${checkboxText}"`).toBeTruthy();
    const displayedDate = dateMatch![0];

    await selectMultiLevelInstances(register, [SELECTED_INSTANCE]);
    await completeMultiLevelYourInformationStep(register, registerData);

    // Tickets step.
    await expect(breadcrumb, 'Event name missing from breadcrumb on Tickets step').toContainText(EVENT_NAME);

    // KNOWN ISSUE: confirmed live 2026-10-28 — the instance's date/time,
    // shown clearly on step 1's own instance checkbox, is not repeated
    // anywhere on the Tickets step (or Billing after it) — only the instance
    // NAME survives (as a heading), the date/time does not. Matches the QA
    // sheet's finding for this ticket ("Event Details are not displayed as
    // expected during the process of Registration", UEP-1004). Remove
    // test.fail() once the Tickets/Billing steps repeat the instance date/time.
    test.fail(true, 'Org-side: instance date/time shown on step 1 is not repeated on the Tickets/Billing steps (QA-confirmed, UEP-1004)');
    await tag('known-issue');
    await label('knownIssue', 'UEP-SUMMIT-87: instance date/time not shown consistently across registration steps');

    const ticketsText = await page.locator('main').innerText();
    expect(
      ticketsText,
      `Tickets step does not show the instance date (${displayedDate}) that was shown on step 1:\n${ticketsText}`
    ).toContain(displayedDate);
  });

});
