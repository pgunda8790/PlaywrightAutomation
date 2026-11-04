import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, openRegistrationForm, getSummitRegistrationRows, cancelExistingRegistrationIfPresent } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// Same dedicated fixture as UEP-SUMMIT-81 — "Required Question Event
// Automation", with one required custom question ("Job Title") rendered
// inline on "Your Information" (Add_Info_Question_Type_1__c/
// Add_Info_Question_Text_1__c on Summit_Events__c).
const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'RequiredQuestionEvent')!;

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-43] Verify a question answer can be edited after Back navigation, before final submission', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(registerData);
    await reactivateSummitEvent(registerData.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openRegistrationForm(page, register);

    const jobTitleInput = page.locator("//label[text()='Job Title']/following-sibling::div//input");

    await test.step('Answer the required question and advance', async () => {
      await register.firstName.fill(String(registerData.FirstName));
      await register.lastName.fill(String(registerData.LastName));
      await register.email.fill(String(registerData.Email));
      await jobTitleInput.fill('QA Engineer');
      await register.nextButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 });
      await expect(register.ticketsStepActive, 'Should advance to "Tickets" once the required question is answered').toBeVisible();
    });

    await test.step('Navigate Back and verify the answer is still there, editable', async () => {
      await register.backButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'visible', timeout: 15000 });

      await expect(jobTitleInput, 'Job Title answer should be retained after Back').toHaveValue('QA Engineer');
      await expect(register.firstName, 'First Name should be retained after Back').toHaveValue(String(registerData.FirstName));
    });

    await test.step('Change the answer and confirm it still proceeds', async () => {
      await jobTitleInput.fill('Senior QA Engineer');
      await register.nextButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 });
      await expect(register.ticketsStepActive, 'Should advance to "Tickets" again with the edited answer').toBeVisible();
    });
  });

});
