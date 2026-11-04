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

  // Single-event counterpart to UEP-SUMMIT-87 (which checks the same thing for
  // a Multi-Level event and found instance date/time missing past step 1).
  // Scoped to the event-name breadcrumb only — UEP-SUMMIT-87 also checks the
  // instance date/time persists, pulled from the multi-level instance
  // checkbox's own text, but a single event has no equivalent element
  // confirmed anywhere in this suite to pull a reliable "this is the date
  // shown elsewhere" string from. Extending this test to date/time needs a
  // live inspection pass first rather than guessing the format.
  test('[UEP-SUMMIT-86] Verify event name stays visible in the breadcrumb across registration steps', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(registerData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openRegistrationForm(page, register);

    const breadcrumb = page.getByRole('navigation', { name: 'Event breadcrumb' });
    await expect(breadcrumb, 'Event name missing from breadcrumb on step 1 (Your Information)').toContainText(registerData.EventName);

    await register.firstName.fill(String(registerData.FirstName));
    await register.lastName.fill(String(registerData.LastName));
    await register.email.fill(String(registerData.Email));
    await completeYourInformationStep(register, registerData);

    await expect(breadcrumb, 'Event name missing from breadcrumb on the next step').toContainText(registerData.EventName);
  });

});
