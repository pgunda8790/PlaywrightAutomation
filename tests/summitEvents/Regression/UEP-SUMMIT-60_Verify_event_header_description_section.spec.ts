import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

// Matches FIXED_SUMMIT_EVENT_FIELDS.Event_Short_Listing_Description__c in
// summitEventSetupHelper.ts — every fixture event gets this exact value
// during setup, so it's safe to assert on verbatim rather than just presence.
const EXPECTED_DESCRIPTION =
  'BU Summit Event shortlisting is conducted to identify and select the most relevant participants, sessions, and opportunities that align with the event objectives. The process ensures effective collaboration, meaningful engagement, and maximum value for attendees through structured evaluation and selection criteria.';

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // "Header" here is the event card's own short description (confirmed
  // live 2026-11-04) — the same element register.description already
  // declared but no spec had used yet.
  test('[UEP-SUMMIT-60] Verify the Event Description/Header section is shown on the event listing', async ({ page }) => {
    const register = new summitRegistrationPage(page, registerData);

    await reactivateSummitEvent(registerData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await verifyEventAvailabilityAndDate(page, register, registerData);

    await expect(register.description, 'Event Description/Header text should be visible on the event listing card').toBeVisible();
    await expect(register.description).toHaveText(EXPECTED_DESCRIPTION);
  });

});
