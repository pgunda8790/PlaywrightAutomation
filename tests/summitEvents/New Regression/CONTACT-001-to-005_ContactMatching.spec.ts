import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { tag, label } from 'allure-js-commons';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  openRegistrationForm,
  completeYourInformationStep,
  passTicketsStep,
  addGuests,
  checkPersonAccountExists,
  findMatchingPersonAccount,
  verifyPersonAccountCreatedOrTagged,
  verifyRegistrationLinkedToExistingPersonAccount,
  verifyNoDuplicatePersonAccountsForEmail,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  verifyRegistration,
  getSummitRegistrationRows,
  verifyEventMetadataAssociatedWithContact,
  verifyCreatedAuditFields,
  makeUniqueEmail,
  makeUniqueName,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL } from '../../../utils/apiHelper';

// Consolidates CONTACT-001 .. CONTACT-005, reusing the exact proven flow from
// UEP-SUMMIT-44/46/47. The base "FreeEventWithDonation" row's static
// Email+Phone are shared by every other spec, and a live check found the
// static email already carries a stale duplicate Person Account pair in this
// org (two Accounts, created 2026-08-24 and 2026-09-30 — pre-existing data
// debt, not something this run created) — reusing it here would make
// "no duplicate Person Accounts" fail before the test even gets to exercise
// real behavior. Randomizing ONLY the email (makeUniqueEmail) isn't enough
// either: the shared static Phone still pre-matches a historical Account via
// findMatchingPersonAccount's Phone+FirstName+LastName rule, while the real
// registration flow links by Email instead — creating a second, unlinked
// Account and failing the "existing Account was reused" check. Randomizing
// Phone too gives this test a genuinely fresh identity with zero pre-existing
// matches by any rule, so "no prior match" (CONTACT-001) is actually true
// rather than an artifact of stale org data.
function makeUniquePhone(basePhone: string): string {
  const stamp = Date.now().toString().slice(-6);
  return `${basePhone.slice(0, 4)}${stamp}`;
}

const testDataRows = getSummitRegistrationRows();
const baseData = testDataRows.find(row => row.Type?.trim() === 'FreeEventWithDonation')!;
const firstRunData = {
  ...baseData,
  Email: makeUniqueEmail(baseData.Email),
  Phone: makeUniquePhone(baseData.Phone),
};
// Same first-3-char prefix as a nickname (e.g. "Rob" -> "Robby") — fuzzy-match
// territory for Person Account Rule 3 (Email + fuzzy FirstName + LastName).
const secondRunData = { ...firstRunData, FirstName: `${firstRunData.FirstName}zz` };

// [CONTACT-004] Reuses the proven "GuestEventWithEmail" fixture (same event,
// "Guest Event Automation", already self-healing via ensureSummitEventReady)
// that tests/summitEvents/Regression/summit_11_GuestPersonAccountValidation.spec.ts
// exercises with 3 guests — trimmed here to a single incomplete (no-email)
// guest, since that's the only outcome CONTACT-004's own AC (UEP-1860, "if a
// guest does not have the minimum amount of info [Name+Email], do not create
// a Person Account for that guest") requires. Own unique Email/GuestDetails
// per run via makeUniqueEmail/makeUniqueName — independent of summit_11's
// flow-state-persisted identities, since this test owns its own data rather
// than sharing that file's dynamic values. Phone must ALSO be randomized
// (makeUniquePhone, same as firstRunData/secondRunData above) — confirmed
// live 2026-11-12: leaving the fixture's static Phone in place pre-matches a
// stale Account via Rule "Phone+FirstName+LastName" before registration,
// while the real flow links the new Account by Email instead, producing a
// false "existing Account was not reused" failure that has nothing to do
// with CONTACT-004's actual behavior.
const guestFixtureBase = testDataRows.find(row => row.Type?.trim() === 'GuestEventWithEmail')!;
const contact004Data = {
  ...guestFixtureBase,
  Email: makeUniqueEmail(guestFixtureBase.Email),
  Phone: makeUniquePhone(guestFixtureBase.Phone),
};
const incompleteGuestFirstName = makeUniqueName('Jordan');
const incompleteGuestLastName = 'Fields';
contact004Data.GuestDetails = `${incompleteGuestFirstName},${incompleteGuestLastName},,Friend,`;
contact004Data.GuestCount = 1;

test.describe('Contact Matching', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(firstRunData?.EventName);
    await markSummitEventDraft(contact004Data?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    await ensureSummitEventReady(firstRunData?.EventName);
    await ensureSummitEventReady(contact004Data?.EventName);
  });

  // ── JIRA STORY: UEP-462 (Done) + UEP-470 (Done) ──
  // Contact Creation for Event Registrants / Bypass Student Validations for
  // non-student Contacts.
  // Validation points covered in this scenario:
  //   1. [CONTACT-001] A registrant with no prior match gets a new Contact/
  //      Person Account created; no duplicate when First/Last/Email exactly
  //      match.
  //   2. [CONTACT-001] Event metadata (Event Name, dates) is reachable from
  //      the Contact record; CreatedDate/CreatedBy audit fields are recorded.
  //   3. [CONTACT-003] A registrant with no student fields (BUID etc.) at
  //      all still completes registration — successful Contact creation IS
  //      the bypass-of-student-validation proof.
  // ────────────────────────────────────────────────────────────
  //
  // [CONTACT-001] New Contact created with no prior match; no duplicate when
  // First/Last/Email exactly match. [CONTACT-003] The registrant here has no
  // student fields (BUID etc.) at all — successful Contact creation/linking
  // IS the bypass-of-student-validation proof; same underlying mechanism, not
  // a separate flow.
  test('[CONTACT-001][CONTACT-003] New Contact is created on first registration, with no student-field validation blocking it', async ({ page }) => {
    const register = new summitRegistrationPage(page, firstRunData);
    let accountExistedBefore = false;
    let existingAccountId: string | null = null;

    await test.step('Open the registration page and fill in attendee details', async () => {
      ({ exists: accountExistedBefore, accountId: existingAccountId } = await checkPersonAccountExists(firstRunData));
      await cancelExistingRegistrationIfPresent(firstRunData);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await reactivateSummitEvent(firstRunData?.EventName);
      await verifyEventAvailabilityAndDate(page, register, firstRunData);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(firstRunData.FirstName));
      await register.lastName.fill(String(firstRunData.LastName));
      await register.email.fill(String(firstRunData.Email));
      await completeYourInformationStep(register, firstRunData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
    });

    await test.step('Complete registration', async () => {
      await expect(register.donationAmount).toBeVisible();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, firstRunData);

      // Lands on Review next, whose final-submit button is "Complete
      // Registration", not "Next" (confirmed live).
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(firstRunData), 'First registration verification failed').toBe(true);
    });

    await test.step('Verify the Person Account, event metadata, and audit trail', async () => {
      const accountCreatedOrTagged = await verifyPersonAccountCreatedOrTagged(firstRunData, accountExistedBefore, existingAccountId);
      expect(accountCreatedOrTagged, 'Person Account creation/tagging verification failed').toBe(true);

      const matchAfterFirst = await findMatchingPersonAccount(firstRunData);
      expect(matchAfterFirst, 'Could not resolve the Person Account created by the first registration').not.toBeNull();
      const firstRegistrationAccountId = matchAfterFirst!.accountId;

      const metadataLinked = await verifyEventMetadataAssociatedWithContact(firstRunData, firstRegistrationAccountId);
      expect(metadataLinked, 'Event metadata not reachable from the Contact record').toBe(true);

      const auditFieldsRecorded = await verifyCreatedAuditFields(firstRunData, firstRegistrationAccountId);
      expect(auditFieldsRecorded, 'CreatedDate/CreatedBy audit fields missing').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-574 (Done) — Duplicate Prevention for Repeat Event Registrants ──
  // Validation points covered in this scenario:
  //   1. A repeat registration under a fuzzy nickname/first-name variant
  //      (same email) should link to the Person Account from the first
  //      registration, not create a new one.
  //   2. No duplicate Person Account should exist for that email afterward.
  //   CONFIRMED FAILING (live bug, no linked Bug ticket — "nothing filed at
  //   all" in the Defect Register) — a second, separate Person Account is
  //   created instead of linking to the first.
  // ──────────────────────────────────────────────────────────────────
  //
  // [CONTACT-002] KNOWN LIVE BUG, confirmed 2026-11-05 (this suite). A repeat
  // registration under a first-3-char-prefix nickname (same email, same last
  // name — e.g. "fernandez" -> "fernandezzz") does NOT link to the Person
  // Account created by the first registration; the real SF backend creates a
  // second, separate Person Account instead. Reproduced twice: once live in
  // this run (two distinct Account Ids resolved for the same email), and once
  // via a pre-existing stale duplicate pair already sitting in this org
  // against the shared static "FreeEventWithDonation" fixture email
  // (Accounts created 2026-08-24 and 2026-09-30 — almost certainly debris
  // from an earlier run of this exact scenario hitting the same bug). The
  // fuzzy-match rule findMatchingPersonAccount implements (Rule 3: exact
  // Email + fuzzy first-3-char FirstName + exact LastName) does not reflect
  // what the live duplicate-management actually does.
  test('[CONTACT-002] A fuzzy-name repeat registration (same email) links to the existing Contact with no duplicate created', async ({ page }) => {
    test.fail(true, 'Org-side: a repeat registration under a nickname/first-name variant (same email) creates a second Person Account instead of linking to the one from the first registration (confirmed live 2026-11-05, and via a matching stale duplicate pair already in the org).');
    await tag('known-issue');
    await label('knownIssue', 'CONTACT-002: fuzzy first-name + exact-email repeat registration creates a duplicate Person Account instead of linking');

    const register = new summitRegistrationPage(page, firstRunData);
    let firstRegistrationAccountId = '';

    await test.step('First registration: fill in attendee details and complete', async () => {
      await cancelExistingRegistrationIfPresent(firstRunData);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await reactivateSummitEvent(firstRunData?.EventName);
      await verifyEventAvailabilityAndDate(page, register, firstRunData);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(firstRunData.FirstName));
      await register.lastName.fill(String(firstRunData.LastName));
      await register.email.fill(String(firstRunData.Email));
      await completeYourInformationStep(register, firstRunData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      await expect(register.donationAmount).toBeVisible();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, firstRunData);
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(firstRunData), 'First registration verification failed').toBe(true);

      const matchAfterFirst = await findMatchingPersonAccount(firstRunData);
      expect(matchAfterFirst, 'Could not resolve the Person Account created by the first registration').not.toBeNull();
      firstRegistrationAccountId = matchAfterFirst!.accountId;
    });

    await test.step('Second registration (fuzzy-name nickname, same email): fill in attendee details and complete', async () => {
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await reactivateSummitEvent(secondRunData?.EventName);
      await verifyEventAvailabilityAndDate(page, register, secondRunData);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(secondRunData.FirstName));
      await register.lastName.fill(String(secondRunData.LastName));
      await register.email.fill(String(secondRunData.Email));
      await completeYourInformationStep(register, secondRunData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      await expect(register.donationAmount).toBeVisible();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, secondRunData);
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(secondRunData), 'Second registration verification failed').toBe(true);
    });

    await test.step('Verify the second registration links to the existing Person Account with no duplicate', async () => {
      await page.waitForTimeout(15000);
      const linkedToExisting = await verifyRegistrationLinkedToExistingPersonAccount(secondRunData, firstRegistrationAccountId);
      expect(linkedToExisting, 'Second registration did not link to the existing Person Account, or a duplicate was created').toBe(true);

      const noDuplicates = await verifyNoDuplicatePersonAccountsForEmail(firstRunData!.Email);
      expect(noDuplicates, 'More than one Person Account exists for the same email').toBe(true);
    });
  });

  // ── JIRA STORY: UEP-1860 (Done) — Person Account Creation for unmatched Event Registrants and Guests ──
  // Validation points covered in this scenario:
  //   1. Primary registrant (no prior match) completes registration successfully.
  //   2. Primary registrant's Person Account is created/tagged correctly.
  //   3. A guest submitted with First+Last Name but no Email still gets a
  //      Summit_Events_Registration__c record created.
  //   4. That guest's Contact__c and Person_Account__c should remain null per
  //      UEP-1860's AC — CONFIRMED FAILING (live bug, matches UEP-2451).
  // ──────────────────────────────────────────────────────────────────────
  //
  // [CONTACT-004] Jira cross-check (UEP-1860, 2026-11-12): its Acceptance
  // Criteria has the zBU_Unverified_Contact__pc line struck through directly
  // in Jira ("~~For Person Accounts created when not match, the field
  // Account.zBU_Unverified_Contact__pc should be checked to TRUE~~") — a live
  // describe() of Account confirms that field does not exist on the object at
  // all (checked 2026-11-12). The tracker's own test description is stale;
  // the REAL current AC is just: (a) an unmatched registrant gets a new
  // Person Account, (b) a guest with only partial info (no Email) gets NO
  // Person Account, with their details still retained on the registration
  // record linked to the primary registrant.
  //
  // KNOWN LIVE BUG, confirmed 2026-11-12 (this suite): (b) does NOT hold. A
  // guest submitted with First+Last Name but no Email still gets a real
  // Contact linked to their Summit_Events_Registration__c record — reproduced
  // live via the current (post-2026-10 wizard redesign) registration flow,
  // so this isn't stale wizard-step handling masking the result (confirmed by
  // cross-checking tests/summitEvents/Regression/summit_11_GuestPersonAccountValidation.spec.ts,
  // which hit an unrelated failure of its own — it never clicks "Complete
  // Registration", a leftover from before that redesign — before it could
  // even reach this assertion). This matches UEP-2451 ("UEP-1860 Guest
  // Registration Issues – Incorrect Person Account Creation...", filed
  // 2026-09-07, still "To Do") almost exactly: "A Person Account is created
  // even when the email address is not provided during event registration...
  // during guest registration." The primary registrant's own Person Account
  // creation (the other half of this AC) is confirmed working correctly.
  test('[CONTACT-004] A new unmatched registrant gets a Person Account; a guest missing Email gets none', async ({ page }) => {
    test.fail(true, 'Org-side: a guest submitted without an Email still gets a Contact/Person Account linked to their registration record, violating UEP-1860\'s own AC ("if a guest does not have the minimum amount of information [Name and Email]... do not create a person account for that guest"). Matches open bug UEP-2451.');
    await tag('known-issue');
    await label('knownIssue', 'CONTACT-004: a no-email guest still gets a Contact/Person Account linked to their registration (matches UEP-2451)');

    const { exists: accountExistedBefore, accountId: existingAccountId } = await checkPersonAccountExists(contact004Data);

    await test.step('Register the primary attendee and add one incomplete (no-email) guest', async () => {
      await cancelExistingRegistrationIfPresent(contact004Data);
      // reactivateSummitEvent MUST run before page.goto() — confirmed live
      // 2026-11-12: the public listing is whatever it was at page load, and a
      // Draft->Active flip made AFTER that load never gets picked up (no
      // auto-refresh), so verifyEventAvailabilityAndDate's event-card lookup
      // times out even though its own SOQL checks correctly see the fresh
      // Active status. Reordering this one call is the entire fix — isolated
      // A/B-tested directly against this same event/fixture.
      await reactivateSummitEvent(contact004Data?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      const register = new summitRegistrationPage(page, contact004Data);
      await verifyEventAvailabilityAndDate(page, register, contact004Data);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(contact004Data.FirstName));
      await register.lastName.fill(String(contact004Data.LastName));
      await register.email.fill(String(contact004Data.Email));
      await completeYourInformationStep(register, contact004Data);
      await handleAlreadyRegisteredError(page, register, contact004Data);

      await expect(register.guestStep).toBeVisible();
      await register.noOfGuests.click();
      await addGuests(page, contact004Data);
      await register.nextButton.click();
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      while (!(await register.eventConfirmationMessage.isVisible())) {
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (!nextStillThere) break;
        await register.nextButton.click();
      }
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 30000 });
      expect(await verifyRegistration(contact004Data), 'Primary registration verification failed').toBe(true);
    });

    await test.step('The primary registrant gets a Person Account created/tagged', async () => {
      const accountCreatedOrTagged = await verifyPersonAccountCreatedOrTagged(contact004Data, accountExistedBefore, existingAccountId);
      expect(accountCreatedOrTagged, 'Primary registrant Person Account creation/tagging verification failed').toBe(true);
    });

    await test.step('The incomplete guest (no Email) gets a registration record but no Person Account', async () => {
      const accessToken = await getSFAccessToken();
      // Same propagation-delay window verifyPersonAccountCreatedOrTagged/
      // verifyGuestPersonAccountCreated poll for, so a slow/buggy async
      // linkage (UEP-2451's claim) isn't missed by checking too early.
      await new Promise((res) => setTimeout(res, 40000));

      const guestRows = await runSOQL(
        `SELECT Id, Contact__c, Person_Account__c
         FROM Summit_Events_Registration__c
         WHERE Registrant_First_Name__c = '${incompleteGuestFirstName}'
           AND Registrant_Last_Name__c = '${incompleteGuestLastName}'
         ORDER BY CreatedDate DESC
         LIMIT 1`,
        accessToken
      );

      expect(guestRows.length, 'Incomplete guest should still get a registration record even without an email').toBe(1);
      expect(guestRows[0].Contact__c, `Guest registration ${guestRows[0].Id} should have no Contact linked (no email was provided)`).toBeNull();
      expect(guestRows[0].Person_Account__c, `Guest registration ${guestRows[0].Id} should have no Person Account linked (no email was provided)`).toBeNull();
    });
  });

  // ── JIRA STORY: UEP-1993 (Done) — Add Person Account Lookup Field on Event Registration Submission ──
  // Validation points covered in this scenario:
  //   1. A fresh registration completes and is verified in
  //      Summit_Events_Registration__c (Status__c = 'Registered').
  //   2. The EVR record's Person_Account__c lookup field is populated once
  //      matching/creation completes, per UEP-1993's AC.
  // ──────────────────────────────────────────────────────────────────────
  //
  // [CONTACT-005] Jira cross-check (UEP-1993, Done 2026-09-11): "Event
  // Registration Submission" is this suite's Summit_Events_Registration__c
  // (EVR) object — confirmed live via describe() that it carries a real
  // Person_Account__c lookup field (Account), separate from the older
  // Contact__c field, and QA's own sign-off comment confirms it's visible on
  // the EVR page layout. Reuses firstRunData's own registration (same flow
  // CONTACT-001 proves) rather than registering again.
  test('[CONTACT-005] The Event Registration (EVR) record\'s Person Account lookup field is populated after matching completes', async ({ page }) => {
    const data = { ...baseData, Email: makeUniqueEmail(baseData.Email), Phone: makeUniquePhone(baseData.Phone) };
    const register = new summitRegistrationPage(page, data);

    await test.step('Complete a fresh registration', async () => {
      await cancelExistingRegistrationIfPresent(data);
      // reactivateSummitEvent before page.goto — see CONTACT-004's comment on
      // the same ordering fix.
      await reactivateSummitEvent(data?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, register, data);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(data.FirstName));
      await register.lastName.fill(String(data.LastName));
      await register.email.fill(String(data.Email));
      await completeYourInformationStep(register, data);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      await expect(register.donationAmount).toBeVisible();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);
    });

    await test.step('The EVR record\'s Person_Account__c lookup is populated', async () => {
      const accessToken = await getSFAccessToken();
      const email = data.Email.trim().toLowerCase();

      let evrRows: any[] = [];
      for (let attempt = 1; attempt <= 4; attempt++) {
        evrRows = await runSOQL(
          `SELECT Id, Person_Account__c
           FROM Summit_Events_Registration__c
           WHERE Registrant_Email__c = '${email}' AND Status__c = 'Registered'
           ORDER BY CreatedDate DESC
           LIMIT 1`,
          accessToken
        );
        if (evrRows.length && evrRows[0].Person_Account__c) break;
        await new Promise((res) => setTimeout(res, 10000));
      }

      expect(evrRows.length, 'EVR record should exist for this registration').toBe(1);
      expect(evrRows[0].Person_Account__c, `EVR ${evrRows[0].Id}'s Person_Account__c should be populated after matching completes`).not.toBeNull();
    });
  });

});
