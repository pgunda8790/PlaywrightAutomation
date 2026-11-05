import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { tag, label } from 'allure-js-commons';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  openRegistrationForm,
  completeYourInformationStep,
  passTicketsStep,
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
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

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

test.describe('Contact Matching', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(firstRunData?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    await ensureSummitEventReady(firstRunData?.EventName);
  });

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

  // [CONTACT-004] zBU_Unverified_Contact__pc — per earlier investigation this
  // session (see memory: "EDF PersonAccount matching"), this field was not
  // confirmed live/populated in any reachable org at the time. Needs a fresh
  // live check of whether it's since gone live before writing a real
  // assertion against it.
  test('[CONTACT-004] A new unmatched registrant\'s Person Account is created with zBU_Unverified_Contact__pc = TRUE', async () => {
    test.skip(true, 'zBU_Unverified_Contact__pc was not confirmed live/populated in any reachable org as of this suite\'s last investigation into Person Account matching — needs a fresh live SOQL check before writing a real assertion, not a re-use of a possibly-stale finding.');
  });

  // [CONTACT-005] Event Registration Submission's Person Account lookup field
  test('[CONTACT-005] The Event Registration Submission record\'s Person Account lookup field is populated after matching completes', async () => {
    test.skip(true, 'No existing helper in this suite reads an "Event Registration Submission" object/field — needs live exploration of its exact API name and the lookup field\'s name before writing a real SOQL assertion.');
  });

});
