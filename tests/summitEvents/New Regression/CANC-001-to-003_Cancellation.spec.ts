import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { loginSF } from '../../../utils/auth';
import {
  openRegistrationForm,
  completeYourInformationStep,
  passTicketsStep,
  verifyRegistration,
  verifyRegistrationCancelled,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  clickRequiredEvent,
  getSummitRegistrationRows,
  makeUniqueEmail,
  matchSummitEventByName,
  clickPayButtonWithRetry,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL } from '../../../utils/apiHelper';

// Consolidates CANC-001 .. CANC-003. Reuses the exact proven
// SF-admin -> Registration -> Experience Cancel Link -> public Review
// Cancellation page -> Cancel My Registration flow from
// summit_4_FreeWithDonation.spec.ts's [UEP-SUMMIT-03][UEP-SUMMIT-33] test.
const registerBase = getSummitRegistrationRows().find(row => row.Type?.trim() === 'FreeEventWithDonation')!;
const registerData = { ...registerBase, Email: makeUniqueEmail(registerBase.Email) };

test.describe('Cancellation', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // Setup only — not one of the 3 numbered scenarios below. Registers the
  // attendee so there's a live registration for CANC-001/002/003 to cancel.
  test('Setup: Register an attendee (prerequisite for the cancellation scenarios below)', async ({ page }) => {
    const register = new summitRegistrationPage(page, registerData);

    await test.step('Open the registration page for Free Event Automation', async () => {
      await cancelExistingRegistrationIfPresent(registerData);
      await reactivateSummitEvent(registerData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await openRegistrationForm(page, register);
    });

    await test.step('Fill in attendee details (name, email)', async () => {
      await register.firstName.fill(String(registerData.FirstName));
      await register.lastName.fill(String(registerData.LastName));
      await register.email.fill(String(registerData.Email));
      await completeYourInformationStep(register, registerData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('Add a donation and proceed to payment', async () => {
      // "FreeEventWithDonation" means the event itself is free, but adding a
      // donation introduces a non-zero Payment Due, which routes through a
      // real Billing/card step before Review — confirmed live and matches
      // summit_4_FreeWithDonation.spec.ts's proven flow.
      await register.donationAmount.click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, registerData);
    });

    await test.step('Enter card details and pay', async () => {
      await page.mouse.wheel(0, 300);
      await register.cardNumber.scrollIntoViewIfNeeded();
      await register.cardNumber.click();
      await register.cardNumber.fill(registerData.cardNumber);
      await register.expiryDate.fill(registerData.expiryDate);
      await register.cvc.fill(String(registerData.cvc));
      await clickPayButtonWithRetry(page, register);
    });

    await test.step('Confirm the registration succeeded', async () => {
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(registerData), 'Registration verification failed').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-1021 (Done) — Registration Cancellation ──
  // Validation points covered in this scenario:
  //   1. [CANC-001] The public Cancel Review page shows the configured
  //      Title/Description.
  //   2. [CANC-002] The attendee can complete the cancellation action.
  //   3. [CANC-003] The registration's Status__c updates to "Cancelled" in
  //      Salesforce after cancellation.
  // ────────────────────────────────────────────────────────────
  test('[CANC-001][CANC-002][CANC-003] Cancel Review Page renders the configured Title/Description, the attendee can complete cancellation, and the Registration status reflects Cancelled', async ({ page, context }) => {
    const summitSF = new summitEventSF(page, registerData);
    let newPage: import('@playwright/test').Page;
    let summitCancel: summitEventSF;

    await test.step('Log in to Salesforce as admin', async () => {
      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(5000);
      await expect(async () => {
        await summitSF.appLauncher.click();
        await expect(summitSF.appSearch).toBeVisible({ timeout: 3000 });
      }).toPass({ timeout: 15000 });
    });

    await test.step('Navigate to the Summit Events tab', async () => {
      await summitSF.appSearch.fill('Summit');
      await summitSF.summitEvents.first().click();
      await summitSF.summitEventsTab.waitFor({ state: 'visible', timeout: 30000 });
      await summitSF.summitEventsTab.click();
      await page.waitForTimeout(3000);
      await summitSF.recentView.waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(1000);
      await summitSF.recentView.click();
      await page.waitForLoadState('domcontentloaded');
      await summitSF.all.click();
      await summitSF.summitEventsAllHeading.waitFor({ state: 'visible', timeout: 10000 });
    });

    await test.step("Open the event and locate the attendee's registration", async () => {
      await page.waitForLoadState('domcontentloaded');
      await clickRequiredEvent(page, registerData);
      await page.waitForLoadState('domcontentloaded');
      await summitSF.summitEventRegistration.click({ timeout: 5000 });
    });

    await test.step('Open the Experience Cancel Link (the public cancellation page)', async () => {
      const evrLink = await summitSF.getEVRLinkByName(registerData.FirstName, registerData.LastName);
      await evrLink.click();

      [newPage] = await Promise.all([
        context.waitForEvent('page'),
        summitSF.cancelRegistrationLink.click(),
      ]);

      summitCancel = new summitEventSF(newPage, registerData);
      await newPage.waitForLoadState('domcontentloaded');
    });

    await test.step('[CANC-001] Verify the Cancel Review page shows the configured title and description', async () => {
      const accessToken = await getSFAccessToken();
      const events = await runSOQL(
        `SELECT Id, Name, Event_Name__c, Event_Cancel_Review_Title__c, Event_Cancel_Review_Description__c FROM Summit_Events__c`,
        accessToken
      );
      const matchedEvent = matchSummitEventByName(events, registerData!.EventName);
      expect(matchedEvent, `Event "${registerData!.EventName}" not found in Salesforce`).toBeTruthy();

      const expectedTitle = matchedEvent.Event_Cancel_Review_Title__c;
      const expectedDescriptionText = String(matchedEvent.Event_Cancel_Review_Description__c ?? '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      const pageText = await newPage.locator('body').innerText();
      expect(pageText, `Cancel Review page should display the configured Title ("${expectedTitle}")`).toContain(expectedTitle);
      if (expectedDescriptionText) {
        expect(pageText, 'Cancel Review page should display the configured Description text').toContain(expectedDescriptionText);
      }
    });

    await test.step('[CANC-002] Complete the cancellation', async () => {
      await summitCancel.cancelRegistrationButton.click();
      await newPage.waitForLoadState('domcontentloaded');
      await expect(summitCancel.cancelConfirmationtext).toBeVisible({ timeout: 15000 });
      await newPage.close();
    });

    await test.step('[CANC-003] Verify the registration status is updated to Cancelled', async () => {
      const isCancelled = await verifyRegistrationCancelled(registerData);
      expect(isCancelled, 'Registration record Status__c was not updated to "Cancelled"').toBe(true);
    });
  });

});
