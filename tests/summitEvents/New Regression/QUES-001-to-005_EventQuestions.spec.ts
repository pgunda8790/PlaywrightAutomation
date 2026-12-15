import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  openRegistrationForm,
  completeYourInformationStep,
  getSummitRegistrationRows,
  cancelExistingRegistrationIfPresent,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// Consolidates QUES-001 .. QUES-005. "Required Question Event Automation" is
// the dedicated fixture with one required custom question ("Job Title", via
// Add_Info_Question_Type_1__c/Add_Info_Question_Text_1__c) — deliberately not
// added to a shared event (every other spec registers without answering a
// Job Title question, which would otherwise block them all). Reuses the
// proven flows from UEP-SUMMIT-81/43/95.
const requiredQuestionData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'RequiredQuestionEvent')!;
const noQuestionsData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

test.describe('Event Questions', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(requiredQuestionData?.EventName);
    await markSummitEventDraft(noQuestionsData?.EventName);
  });

  test('Summit Events need to be created', async () => {
    await ensureSummitEventReady(requiredQuestionData?.EventName);
    await ensureSummitEventReady(noQuestionsData?.EventName);
  });

  // ── JIRA STORY: UEP-1013 (Done) — Build summitEventsAdditionalQuestions LWC ──
  // Validation points covered in this scenario:
  //   1. [QUES-001] The configured required question field ("Job Title")
  //      displays on Your Information.
  //   2. [QUES-004] Leaving it blank blocks Next with an inline error.
  //   3. [QUES-004] Answering it allows progression to the next step.
  //   4. [QUES-003] Navigating Back retains the answer, editable, and
  //      re-advancing with the edited answer still works.
  // ──────────────────────────────────────────────────────────────
  //
  // [QUES-001] Configured question field displays. [QUES-004] Required
  // question blocks Next until answered, with an inline error. [QUES-003]
  // The answer can be edited after Back navigation, before final submission.
  test('[QUES-001][QUES-003][QUES-004] A configured required question displays, blocks progression until answered, and remains editable on Back', async ({ page }) => {
    await cancelExistingRegistrationIfPresent(requiredQuestionData);
    await reactivateSummitEvent(requiredQuestionData.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, requiredQuestionData);
    await verifyEventAvailabilityAndDate(page, register, requiredQuestionData);
    await openRegistrationForm(page, register);

    const jobTitleInput = page.locator("//label[text()='Job Title']/following-sibling::div//input");
    const jobTitleError = page.locator("//div[span[text()='Job Title'] and normalize-space(text())='Complete this field.']");

    await test.step('[QUES-001] The configured question field is displayed', async () => {
      await expect(jobTitleInput, 'Configured "Job Title" question should display on Your Information').toBeVisible();
    });

    await test.step('[QUES-004] Leaving it blank blocks Next with an inline error', async () => {
      await register.firstName.fill(String(requiredQuestionData.FirstName));
      await register.lastName.fill(String(requiredQuestionData.LastName));
      await register.email.fill(String(requiredQuestionData.Email));
      // Phone is its own required field on this step (see "Summit contact
      // requirements gaps" memory — live/blocking since 2026-10-09). Not
      // filling it would leave Next blocked even after Job Title is answered
      // below, masquerading as a Job Title-specific validation problem.
      const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (phoneVisible) {
        await register.phone.fill(String(requiredQuestionData.Phone));
      }
      await register.nextButton.click();
      await expect(register.yourInformationStepActive).toBeVisible();
      await expect(jobTitleError).toBeVisible();
    });

    await test.step('[QUES-004] Answering it allows progression', async () => {
      await jobTitleInput.fill('QA Engineer');
      // Tab out to force a blur before clicking Next — fill() alone sets the
      // value and fires input events but not necessarily blur, and this
      // field's inline-error clearing/re-validation (just asserted above)
      // appeared blur-driven in a live repro: without it, Next intermittently
      // never advances even though the value is visibly filled in.
      await jobTitleInput.press('Tab');
      await register.nextButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 });
      await expect(register.ticketsStepActive).toBeVisible();
    });

    await test.step('[QUES-003] Navigating Back retains the answer, editable, and re-advancing still works', async () => {
      await register.backButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'visible', timeout: 15000 });
      await expect(jobTitleInput, 'Answer should be retained after Back').toHaveValue('QA Engineer');

      await jobTitleInput.fill('Senior QA Engineer');
      await register.nextButton.click();
      await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 });
      await expect(register.ticketsStepActive, 'Should advance again with the edited answer').toBeVisible();
    });
  });

  // ── JIRA STORY: UEP-1013 (Done) — Build summitEventsAdditionalQuestions LWC (no-questions case) ──
  // Validation points covered in this scenario:
  //   1. No "Questions"-labeled step appears in the step indicator when the
  //      event has no custom questions configured.
  // ──────────────────────────────────────────────────────────────
  test('[QUES-005] The additional-questions step is skipped automatically when no questions are configured', async ({ page }) => {
    let register!: summitRegistrationPage;

    await test.step('Open the registration form for an event with no questions configured', async () => {
      await cancelExistingRegistrationIfPresent(noQuestionsData);
      await reactivateSummitEvent(noQuestionsData.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      register = new summitRegistrationPage(page, noQuestionsData);
      await verifyEventAvailabilityAndDate(page, register, noQuestionsData);
      await openRegistrationForm(page, register);
      await register.stepLabels.first().waitFor({ state: 'visible', timeout: 15000 });
    });

    await test.step('No "Questions" step appears in the step indicator', async () => {
      const labels = await register.stepLabels.allInnerTexts();
      const questionsStep = labels.find((label) => /question/i.test(label));
      expect(questionsStep, `No "Questions" step should appear when none are configured — full step list: ${JSON.stringify(labels)}`).toBeUndefined();
    });
  });

  // ── JIRA STORY: UEP-1013 (Done) — Build summitEventsAdditionalQuestions LWC (invalid data) ──
  // Validation points: NOT AUTOMATED. "Job Title" is a free-text field with
  // no obvious invalid-value case established yet — needs live exploration
  // of what validation (if any) applies beyond "required" before writing a
  // real assertion.
  // ──────────────────────────────────────────────────────────────
  //
  // [QUES-002] Genuinely not yet automated.
  test('[QUES-002] Invalid data entry on question fields shows appropriate validation messages; fields are accessible and properly labeled', async () => {
    test.skip(true, 'No existing spec exercises INVALID (as opposed to missing/required) input on a configured question field — "Job Title" is a free-text field with no obvious invalid-value case established yet. Needs live exploration of what validation (if any) applies beyond "required" before writing a real assertion.');
  });

});
