import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, openRegistrationForm, getSummitRegistrationRows, cancelExistingRegistrationIfPresent } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// No existing fixture has a custom "Additional Info Question" configured
// (confirmed live — none of the "Summit Event Creation" rows set
// Add_Info_Question_Type_N__c), so any of them proves the negative case. Uses
// "Free Event Automation", the same fixture UEP-SUMMIT-90 already drives.
const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-95] Verify the Questions step is skipped (not shown) when no questions are configured', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(registerData.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openRegistrationForm(page, register);
    await register.stepLabels.first().waitFor({ state: 'visible', timeout: 15000 });

    const labels = await register.stepLabels.allInnerTexts();
    const questionsStep = labels.find((label) => /question/i.test(label));
    expect(questionsStep, `No "Questions" step should appear when none are configured — full step list: ${JSON.stringify(labels)}`).toBeUndefined();
  });

});
