import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, openRegistrationForm, getSummitRegistrationRows, cancelExistingRegistrationIfPresent } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// Dedicated fixture — "Required Question Event Automation" — configured with
// one required custom question ("Job Title", via Add_Info_Question_Type_1__c/
// Add_Info_Question_Text_1__c on Summit_Events__c; see summitEventSetupHelper.ts).
// Deliberately NOT added to an existing shared event (e.g. "Free Event
// Automation") — every other spec already registers for those without
// answering a Job Title question, so adding one there would block them all.
const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'RequiredQuestionEvent')!;

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-81] Verify a required question blocks Next until answered, then allows progress', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(registerData.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openRegistrationForm(page, register);

    const jobTitleInput = page.locator("//label[text()='Job Title']/following-sibling::div//input");
    const jobTitleError = page.locator("//div[span[text()='Job Title'] and normalize-space(text())='Complete this field.']");

    await test.step('Leave the required question blank and attempt Next', async () => {
      await register.firstName.fill(String(registerData.FirstName));
      await register.lastName.fill(String(registerData.LastName));
      await register.email.fill(String(registerData.Email));
      await register.nextButton.click();

      await expect(register.yourInformationStepActive, 'Should remain blocked on "Your Information" with the question unanswered').toBeVisible();
      await expect(jobTitleError, 'Inline "Complete this field." error should show for the required question').toBeVisible();
    });

    await test.step('Answer the required question and confirm it now proceeds', async () => {
      await jobTitleInput.fill('QA Engineer');
      await register.nextButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 });
      await expect(register.ticketsStepActive, 'Should advance to "Tickets" once the required question is answered').toBeVisible();
    });
  });

});
