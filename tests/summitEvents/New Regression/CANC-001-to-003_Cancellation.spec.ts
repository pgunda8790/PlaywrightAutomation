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
    // The default 120s project timeout left no room for
    // verifyRegistrationCancelled's own (now-longer) poll budget on top of
    // the SF-admin UI steps above it — confirmed live 2026-12-11 this was a
    // pure propagation-delay flake, not a product bug (manually cancelling
    // via the same Experience Cancel Link does flip Status__c to "Cancelled",
    // just later than the old 60s poll window covered).
    test.setTimeout(300_000);

    const summitSF = new summitEventSF(page, registerData);
    let newPage: import('@playwright/test').Page;
    let summitCancel: summitEventSF;

    await test.step('Log in to Salesforce as admin', async () => {
      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
    });

    await test.step("Navigate directly to the attendee's own registration record", async () => {
      // getEVRLinkByName's First+Last-Name row lookup in the Summit Events
      // Registrations related list is unreliable once that list accumulates
      // many rows sharing this fixture's static First/Last Name (only Email
      // varies per run, by design — see registerData above) — confirmed live
      // 2026-12-11: across several runs today, its .last() pick landed on a
      // different STALE "Registered" row each time (some dating back to
      // 2026-11-04), which got cancelled instead of the row created above.
      // This run's own registration was then silently left "Registered"
      // forever, which is exactly what made CANC-003 fail/flake even though
      // the cancellation flow itself works. Looking the exact record up by
      // this run's own unique Email (same query verifyRegistrationCancelled
      // uses below) and navigating straight to its record page by Id removes
      // the ambiguity entirely — same proven
      // page.goto(`${orgURL}/lightning/r/Summit_Events_Registration__c/...`)
      // pattern REG-017/ORIENT-001 already use.
      const accessToken = await getSFAccessToken();
      const email = registerData.Email.trim().toLowerCase();
      const [registration] = await runSOQL(
        `SELECT Id FROM Summit_Events_Registration__c
         WHERE Registrant_Email__c = '${email}'
           AND Registrant_First_Name__c = '${registerData.FirstName.trim()}'
           AND Registrant_Last_Name__c = '${registerData.LastName.trim()}'
         ORDER BY CreatedDate DESC
         LIMIT 1`,
        accessToken
      );
      expect(registration, `Could not find the Summit_Events_Registration__c record for ${email}`).toBeTruthy();

      await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events_Registration__c/${registration.Id}/view`);
      await page.waitForLoadState('domcontentloaded');
    });

    await test.step('Open the Experience Cancel Link (the public cancellation page)', async () => {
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

      // The Cancel Review LWC finishes its async render after
      // domcontentloaded fires (a prior run caught the page mid-"Loading..."
      // because of this) — cancelRegistrationButton is the one stable,
      // already-proven locator on this page, so wait for it first.
      await summitCancel.cancelRegistrationButton.waitFor({ state: 'visible', timeout: 15000 });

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
