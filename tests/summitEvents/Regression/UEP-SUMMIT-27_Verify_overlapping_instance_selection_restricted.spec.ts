import { test, expect } from '@playwright/test';
import { tag, label } from 'allure-js-commons';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, openMultiLevelRegistrationForm } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const EVENT_NAME = 'Multi-Level Event Automation';

// "Future Leaders Networking Session" (09:00-10:00) and "Innovation Panel
// Discussion" (09:30-10:30) are fixtures in the "Summit Event Instances"
// sheet set up specifically to overlap — see data/summitEvents_test_data.xlsx.
const FIRST_INSTANCE = 'Future Leaders Networking Session';
const OVERLAPPING_INSTANCE = 'Innovation Panel Discussion';

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(EVENT_NAME);
  });

  test('[UEP-SUMMIT-01] Multi-Level Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(EVENT_NAME);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-27] Verify restriction on selecting overlapping instances', async ({ page }) => {
    // KNOWN ISSUE: confirmed live 2026-10-28 — selecting two time-overlapping
    // instances is currently allowed with no validation of any kind (both
    // stay checked, the fee total and "Register for N Events" button update
    // normally as if nothing were wrong). Matches the QA sheet's own finding
    // for this ticket ("Able to register for multiple events occurring at
    // same time"). Remove test.fail() once an overlap guard ships.
    test.fail(true, 'Org-side: no overlap restriction enforced when selecting two time-overlapping Multi-Level instances (QA-confirmed, UEP-1020)');
    await tag('known-issue');
    await label('knownIssue', 'UEP-SUMMIT-27: overlapping Multi-Level instances can both be selected with no validation');

    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openMultiLevelRegistrationForm(page, register);

    await register.multiLevelInstanceCheckbox(FIRST_INSTANCE).check();
    await register.multiLevelInstanceCheckbox(OVERLAPPING_INSTANCE).check();

    // Expected (currently failing) behavior: the system should prevent the
    // second, time-overlapping instance from staying selected.
    await expect(
      register.multiLevelInstanceCheckbox(OVERLAPPING_INSTANCE),
      'Overlapping instance should have been blocked/unchecked, but the system allowed both to stay selected'
    ).not.toBeChecked();
  });

});
