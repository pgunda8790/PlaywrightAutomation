import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, openRegistrationForm, getSummitRegistrationRows, cancelExistingRegistrationIfPresent } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// Three already-existing fixtures, independently covering: both config flags
// off, Donation-only on, and Guest-only on. "All Features Event Automation"
// (the only fixture with BOTH flags on) is deliberately not used here — its
// Register link is blocked by an unrelated, already-documented live bug (see
// OBSERVATIONS.txt / project_summit_allfeatures_register_microsoft_href_bug).
const BOTH_OFF = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'PaidEventNoDonation')!;
const DONATION_ONLY = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;
const GUEST_ONLY = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'GuestEvent')!;

async function getStepLabels(page: any, register: summitRegistrationPage, registerData: any): Promise<string[]> {
  await cancelExistingRegistrationIfPresent(registerData);
  await reactivateSummitEvent(registerData.EventName);
  await page.goto(process.env.summitEventUrl!);
  await page.waitForLoadState('domcontentloaded');
  await verifyEventAvailabilityAndDate(page, register, registerData);
  await openRegistrationForm(page, register);
  await register.stepLabels.first().waitFor({ state: 'visible', timeout: 15000 });
  return register.stepLabels.allInnerTexts();
}

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(BOTH_OFF?.EventName);
    await markSummitEventDraft(DONATION_ONLY?.EventName);
    await markSummitEventDraft(GUEST_ONLY?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Events need to be created', async () => {
    for (const row of [BOTH_OFF, DONATION_ONLY, GUEST_ONLY]) {
      const eventId = await ensureSummitEventReady(row.EventName);
      expect(eventId, `ensureSummitEventReady returned no Id for "${row.EventName}"`).toBeTruthy();
    }
  });

  test('[UEP-SUMMIT-91] Verify step indicator excludes Donation and Guests when both are off', async ({ page }) => {
    const register = new summitRegistrationPage(page, BOTH_OFF);
    const labels = await getStepLabels(page, register, BOTH_OFF);
    expect(labels, `Step list for "${BOTH_OFF.EventName}": ${JSON.stringify(labels)}`).not.toContain('Donation');
    expect(labels, `Step list for "${BOTH_OFF.EventName}": ${JSON.stringify(labels)}`).not.toContain('Guests');
  });

  test('[UEP-SUMMIT-91] Verify step indicator includes Donation when configured (Guests still excluded)', async ({ page }) => {
    const register = new summitRegistrationPage(page, DONATION_ONLY);
    const labels = await getStepLabels(page, register, DONATION_ONLY);
    expect(labels, `Step list for "${DONATION_ONLY.EventName}": ${JSON.stringify(labels)}`).toContain('Donation');
    expect(labels, `Step list for "${DONATION_ONLY.EventName}": ${JSON.stringify(labels)}`).not.toContain('Guests');
  });

  test('[UEP-SUMMIT-91] Verify step indicator includes Guests when configured (Donation still excluded)', async ({ page }) => {
    const register = new summitRegistrationPage(page, GUEST_ONLY);
    const labels = await getStepLabels(page, register, GUEST_ONLY);
    expect(labels, `Step list for "${GUEST_ONLY.EventName}": ${JSON.stringify(labels)}`).toContain('Guests');
    expect(labels, `Step list for "${GUEST_ONLY.EventName}": ${JSON.stringify(labels)}`).not.toContain('Donation');
  });

});
