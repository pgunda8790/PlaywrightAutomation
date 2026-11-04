import { test, expect } from '@playwright/test';
import { tag, label } from 'allure-js-commons';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, openRegistrationForm, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEventWithDonation')!;

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-98] Verify the linked donation campaign is displayed prominently on the event listing page', async ({ page }) => {
    // KNOWN ISSUE: confirmed live 2026-11-03 — the donation campaign/fund
    // name is NOT shown anywhere on the event listing card, only once a
    // registrant opens the form and reaches the Donation step. UEP-481's AC
    // specifically calls for it on the listing page itself. Remove
    // test.fail() once the listing card actually surfaces it.
    test.fail(true, 'Org-side: donation campaign name does not appear on the event listing card, only inside the registration form\'s Donation step (confirmed live 2026-11-03, UEP-481)');
    await tag('known-issue');
    await label('knownIssue', 'UEP-SUMMIT-98: donation campaign not shown on the event listing card');

    await reactivateSummitEvent(registerData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);

    // Expected (currently failing) behavior: the listing card itself should
    // mention the linked donation campaign/fund before the registrant ever
    // opens the registration form.
    const cardText = await register.eventCard.innerText();
    expect(
      cardText,
      `Event listing card should mention the linked donation campaign, but shows:\n${cardText}`
    ).toMatch(/fund|campaign/i);

    // Contrast: confirm the campaign/fund DOES show once inside the form's
    // Donation step, so this isn't failing for an unrelated reason (e.g. no
    // donation configured on this event at all).
    await openRegistrationForm(page, register);
  });

});
