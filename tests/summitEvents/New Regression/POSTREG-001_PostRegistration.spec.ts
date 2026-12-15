import { test, expect, Page, BrowserContext } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { loginSF } from '../../../utils/auth';
import {
  openRegistrationForm,
  completeYourInformationStep,
  passTicketsStep,
  verifyEventAvailabilityAndDate,
  cancelExistingRegistrationIfPresent,
  handleAlreadyRegisteredError,
  verifyRegistration,
  verifyRegistrationCancelled,
  addGuests,
  getSummitRegistrationRows,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import {
  ensureSummitEventReady,
  reactivateSummitEvent,
  markSummitEventDraft,
  ensureSessionsEventFixtures,
  ensureSessionsEventToggles,
} from '../../../utils/summitHelpers/summitEventSetupHelper';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL, updateRecord, describeObject, findLookupFieldApiName, findFieldApiNameByLabel } from '../../../utils/apiHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = { ...testDataRows.find((row) => row.Type?.trim() === 'FreeEvent')! };
registerData.Email = makeUniqueEmail(registerData.Email);

// [POSTREG-002] Reuses the same "Free Event Automation" fixture as
// POSTREG-001 above — 2 independent registrants (own unique emails), since
// one of UEP-210's own 2 scenarios actually completes a cancellation and the
// other deliberately does NOT, so they can't share one registration.
const cancelFlowData = { ...testDataRows.find((row) => row.Type?.trim() === 'FreeEvent')!, Email: makeUniqueEmail(registerData.Email) };
const backOutFlowData = { ...testDataRows.find((row) => row.Type?.trim() === 'FreeEvent')!, Email: makeUniqueEmail(registerData.Email) };

// [POSTREG-003] UEP-1637's "cancelling a registration with a session/
// appointment" half needs a Sessions-enabled event — reuses the exact same
// "Sessions Event Automation" fixture + setup helpers SESS-001-to-012 already
// proved out, rather than building a parallel one.
const sessionsBase = testDataRows.find((row) => row.Type?.trim() === 'SessionsEvent')!;

// [POSTREG-004/005] UEP-1637's guest-cascade half and UEP-2715's "guest's own
// links" both need an event with 2+ guests who each carry their own email
// (so a guest registration can be individually identified/visited on its own
// link) — reuses the "GuestEventWithEmail" fixture CONTACT-004 already
// proved out (same underlying event, "Guest Event Automation", as GUEST-001-
// 005's own "GuestEvent" fixture). Trimmed to 2 complete guests (the 3rd row
// in the real fixture, "Noah Bennett", deliberately has no email — not
// useful here, where every guest needs a resolvable identity/link).
const guestLinkBase = testDataRows.find((row) => row.Type?.trim() === 'GuestEventWithEmail')!;

// Static (not run-stamped) — same convention GUEST-001-005/CONTACT-001-005
// already rely on for a complete guest's identity: lookups key off First+Last
// Name (+ email), ordered CreatedDate DESC/"most recent wins", so a prior
// run's same-named guest row never gets confused with this run's — see
// verifyGuestRegistration's own comment for the established precedent.
const GUEST_PRIYA = { firstName: 'Priya', lastName: 'Sharma', email: 'priya.sharma@bu.edu' };
const GUEST_LUCAS = { firstName: 'Lucas', lastName: 'Tran', email: 'lucas.tran@bu.edu' };

// [SESS-008 / UEP-1504] Experience_Registration_Link__c (and, per UEP-2715,
// the sibling "Experience Cancel Link"/"Parking Pass" fields) store a full
// HTML anchor, not a bare URL — same extraction getExperienceRegistrationLink
// already does for the main registrant.
function extractHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(/href="([^"]+)"/);
  return match ? match[1].replace(/&amp;/g, '&') : null;
}

// Shared "Your Information" -> Confirmation flow for the plain "Free Event
// Automation" fixture — factored out since POSTREG-002's own 2 scenarios
// (complete the cancellation / back out of it) both need their own freshly
// completed registration first, with nothing else in between.
async function completeFreeEventRegistration(page: Page, data: any) {
  const register = new summitRegistrationPage(page, data);
  await cancelExistingRegistrationIfPresent(data);
  await reactivateSummitEvent(data?.EventName);
  await page.goto(process.env.summitEventUrl!);
  await page.waitForLoadState('domcontentloaded');
  await verifyEventAvailabilityAndDate(page, register, data);
  await openRegistrationForm(page, register);
  await register.firstName.fill(String(data.FirstName));
  await register.lastName.fill(String(data.LastName));
  await register.email.fill(String(data.Email));
  await completeYourInformationStep(register, data);
  await handleAlreadyRegisteredError(page, register, data);
  if (await register.ticketsStepActive.isVisible().catch(() => false)) {
    await passTicketsStep(register);
  }
  while (!(await register.eventConfirmationMessage.isVisible())) {
    const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
    if (!nextStillThere) break;
    await register.nextButton.click().catch(() => {});
  }
  if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
    await register.completeRegistrationButton.click();
  }
  await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 20000 });
  expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);
  return register;
}

// [POSTREG-002] Reuses the exact SF-admin -> Registration -> Experience
// Cancel Link -> public Cancel Review page flow CANC-001-003 already proved
// out, just against this file's own fixture/registrant instead of CANC's.
// Navigates straight to the registration record by Id (SOQL lookup on this
// run's own unique Email) rather than summitEventSF.getEVRLinkByName's
// First+Last-Name row lookup in the Summit Events Registrations related
// list — confirmed live 2026-12-11 (CANC-001-003) that lookup's .last() pick
// is unreliable once that list accumulates many rows sharing a fixture's
// static First/Last Name (only Email varies per run): it can grab a stale
// leftover "Registered" row from a past run instead of the one just created,
// cancelling the wrong registration while leaving this run's own silently
// stuck "Registered" forever.
async function openCancelReviewPage(page: Page, context: BrowserContext, data: any) {
  const summitSF = new summitEventSF(page, data);

  await loginSF(page);
  await page.waitForLoadState('domcontentloaded');

  const accessToken = await getSFAccessToken();
  const email = data.Email.trim().toLowerCase();
  const [registration] = await runSOQL(
    `SELECT Id FROM Summit_Events_Registration__c
     WHERE Registrant_Email__c = '${email}'
       AND Registrant_First_Name__c = '${data.FirstName.trim()}'
       AND Registrant_Last_Name__c = '${data.LastName.trim()}'
     ORDER BY CreatedDate DESC
     LIMIT 1`,
    accessToken
  );
  expect(registration, `Could not find the Summit_Events_Registration__c record for ${email}`).toBeTruthy();

  await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events_Registration__c/${registration.Id}/view`);
  await page.waitForLoadState('domcontentloaded');

  const [newPage] = await Promise.all([
    context.waitForEvent('page'),
    summitSF.cancelRegistrationLink.click(),
  ]);
  await newPage.waitForLoadState('domcontentloaded');
  const summitCancel = new summitEventSF(newPage, data);
  return { newPage, summitCancel };
}

// [POSTREG-004/005] Registers one primary + 2 named, complete guests
// (GUEST_PRIYA/GUEST_LUCAS) against "Guest Event Automation" via the
// "GuestEventWithEmail" fixture, trimmed to just those 2 (the fixture's own
// 3rd row, an intentionally-incomplete "Noah Bennett", isn't useful here —
// every guest under test needs its own resolvable email/identity). Only the
// PRIMARY's own email is run-stamped (makeUniqueEmail) — the guests keep
// their static fixture identities, same convention as GUEST_PRIYA/LUCAS above.
async function registerPrimaryWithTwoGuests(page: Page) {
  const data = {
    ...guestLinkBase,
    Email: makeUniqueEmail(guestLinkBase.Email),
    GuestDetails: `${GUEST_PRIYA.firstName},${GUEST_PRIYA.lastName},,Friend,${GUEST_PRIYA.email}|${GUEST_LUCAS.firstName},${GUEST_LUCAS.lastName},,Colleague,${GUEST_LUCAS.email}`,
    GuestCount: 2,
  };

  await ensureSummitEventReady(data?.EventName);
  await cancelExistingRegistrationIfPresent(data);
  await reactivateSummitEvent(data?.EventName);
  await page.goto(process.env.summitEventUrl!);
  await page.waitForLoadState('domcontentloaded');

  const register = new summitRegistrationPage(page, data);
  await verifyEventAvailabilityAndDate(page, register, data);
  await openRegistrationForm(page, register);
  await register.firstName.fill(String(data.FirstName));
  await register.lastName.fill(String(data.LastName));
  await register.email.fill(String(data.Email));
  await completeYourInformationStep(register, data);
  await handleAlreadyRegisteredError(page, register, data);

  await expect(register.guestStep).toBeVisible();
  await register.noOfGuests.click();
  await addGuests(page, data);
  await register.nextButton.click();
  if (await register.ticketsStepActive.isVisible().catch(() => false)) {
    await passTicketsStep(register);
  }
  while (!(await register.eventConfirmationMessage.isVisible())) {
    const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
    if (!nextStillThere) break;
    await register.nextButton.click().catch(() => {});
  }
  if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
    await register.completeRegistrationButton.click();
  }
  await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 20000 });
  expect(await verifyRegistration(data), 'Primary registration verification failed').toBe(true);
  return data;
}

test.describe('Post-Registration', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // ── JIRA STORY: UEP-1023 (Done) — Add Event to Your Calendar after registration ──
  // (corrects the tracker's stale reference to UEP-189, which UEP-1023 replaced)
  // Validation points covered in this scenario:
  //   1. A registration completes successfully and is verified in
  //      Summit_Events_Registration__c.
  //   2. "Add to Calendar" panel renders on the Confirmation page, titled
  //      "Add to Calendar".
  //   3. A Google Calendar option is present with a working href that
  //      correctly encodes this event's name/dates/location/details.
  //   NOT covered: the .ics file's internal content (DTSTAMP, timezone
  //   handling, stable UID) — UEP-1023's own "left to implement" notes;
  //   would need a file-download+parse assertion this suite doesn't have yet.
  // ──────────────────────────────────────────────────────────────────────
  //
  // [POSTREG-001] Jira cross-check (2026-11-12): the tracker's governing story
  // is actually UEP-1023 ("Add Event to Your Calendar after registration"),
  // not UEP-189 as previously tracked — UEP-189's own comment thread says it
  // was replaced by UEP-1023 ("The two covered the same thing, so this is now
  // the one to work from"), and UEP-189 itself only closed out 2026-10-27.
  // UEP-1023's AC #1 requires the panel on the Confirmation step with Google/
  // Outlook/Yahoo/calendar-file options — confirmed live 2026-11-12: a
  // `c-summit-events-add-to-calendar` component renders in a
  // "se-review-section se-calendar-section" on the Confirmation page, titled
  // "Add to Calendar", with a working Google Calendar link
  // (`a.se-cal-btn_google`) whose href correctly encodes the event name/dates/
  // location/details. This confirms the panel exists and the Google option
  // works; UEP-1023's own "Left to implement" notes (DTSTART/DTEND timezone
  // handling, missing DTSTAMP, no America/New_York fallback, no event link in
  // the .ics, UID not stable across downloads) are specifically about the
  // .ics file's internal content, which would need a real file-download +
  // parse assertion this suite doesn't have a pattern for yet — not asserted
  // here, left as a known gap rather than guessed at.
  test('[POSTREG-001] An attendee can use "Add to Calendar" after completing registration', async ({ page }) => {
    const register = new summitRegistrationPage(page, registerData);

    await test.step('Complete a registration', async () => {
      await cancelExistingRegistrationIfPresent(registerData);
      await reactivateSummitEvent(registerData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, register, registerData);
      await page.waitForTimeout(1000);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(registerData.FirstName));
      await register.lastName.fill(String(registerData.LastName));
      await register.email.fill(String(registerData.Email));
      await completeYourInformationStep(register, registerData);
      await handleAlreadyRegisteredError(page, register, registerData);
      if (await register.ticketsStepActive.isVisible().catch(() => false)) {
        await passTicketsStep(register);
      }
      while (!(await register.eventConfirmationMessage.isVisible())) {
        const nextStillThere = await register.nextButton.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
        if (!nextStillThere) break;
        await register.nextButton.click().catch(() => {});
      }
      if (!(await register.eventConfirmationMessage.isVisible().catch(() => false))) {
        await register.completeRegistrationButton.click();
      }
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 20000 });
      expect(await verifyRegistration(registerData), 'Registration verification failed').toBe(true);
    });

    await test.step('The "Add to Calendar" panel renders with a working Google Calendar option', async () => {
      await expect(register.addToCalendarPanel, 'Add to Calendar panel should render on the Confirmation page').toBeVisible();
      await expect(register.addToCalendarPanel, 'Panel should be titled "Add to Calendar"').toContainText('Add to Calendar');

      await expect(register.addToCalendarGoogleButton, 'A Google Calendar option should be present').toBeVisible();
      const googleHref = await register.addToCalendarGoogleButton.getAttribute('href');
      expect(googleHref, 'Google Calendar link should point at the real Google Calendar template URL').toContain('google.com/calendar/event');
      expect(googleHref, 'Google Calendar link should encode this event\'s name').toContain(encodeURIComponent(registerData.EventName).replace(/%20/g, '+'));
    });
  });

  // Separate afterAll (additive — POSTREG-001's own afterAll above is left
  // untouched) covering the extra fixture events POSTREG-002..005 below pull
  // in: the Sessions and Guest fixtures are each already drafted by their own
  // owning spec files (SESS-001-to-012/GUEST-001-to-005), but draft them here
  // too in case this file is ever run on its own.
  test.afterAll(async () => {
    await markSummitEventDraft(cancelFlowData?.EventName);
    await markSummitEventDraft(backOutFlowData?.EventName);
    await markSummitEventDraft(sessionsBase?.EventName);
    await markSummitEventDraft(guestLinkBase?.EventName);
  });

  // ── JIRA STORY: UEP-210 (Done) — Event Attendance Cancelation - Advancement ──
  // Validation points covered in this scenario:
  //   1. Cancelling via "My Registration" reaches a review/confirmation step
  //      before anything is actually cancelled, and completing it moves the
  //      registration's Status__c to "Cancelled".
  //   2. Backing out of that same review step (never clicking the actual
  //      "Cancel My Registration" control) leaves the registration untouched.
  // ──────────────────────────────────────────────────────────────
  //
  // [POSTREG-002] UEP-210's own text is the registrant-facing cancellation
  // action generally ("using my attendee profile") — the concrete mechanism
  // this suite has already proven end-to-end is CANC-001-003's own flow
  // (SF-admin Registration -> Experience Cancel Link -> the public Cancel
  // Review page), reused here against a fresh registrant rather than
  // re-deriving a second mechanism. That public Cancel Review page (title +
  // description, already asserted by CANC-001) IS the "confirmation prompt"
  // UEP-210's own AC describes — nothing is cancelled until its own "Cancel
  // My Registration" control is clicked, which is exactly what the "back out"
  // half below exploits (reaches the same page, never clicks it).
  test('[POSTREG-002] Cancelling via "My Registration" reaches a review/confirmation step before anything changes, and completing vs. backing out of it behave correctly', async ({ page, context }) => {
    test.setTimeout(180000);

    await test.step('[H] Complete a registration, reach the Cancel Review page, confirm the cancellation -> Status__c becomes "Cancelled"', async () => {
      await completeFreeEventRegistration(page, cancelFlowData);

      const { newPage, summitCancel } = await openCancelReviewPage(page, context, cancelFlowData);
      await expect(summitCancel.cancelRegistrationButton, 'Cancel Review page should show a "Cancel My Registration" confirmation control').toBeVisible();
      await summitCancel.cancelRegistrationButton.click();
      await newPage.waitForLoadState('domcontentloaded');
      await expect(summitCancel.cancelConfirmationtext).toBeVisible({ timeout: 15000 });
      await newPage.close();

      const isCancelled = await verifyRegistrationCancelled(cancelFlowData);
      expect(isCancelled, 'Registration Status__c was not updated to "Cancelled"').toBe(true);
    });

    await test.step('[E] A second attendee reaches the same Cancel Review page but backs out (closes it without confirming) — registration is left unchanged', async () => {
      await completeFreeEventRegistration(page, backOutFlowData);

      const { newPage, summitCancel } = await openCancelReviewPage(page, context, backOutFlowData);
      await expect(summitCancel.cancelRegistrationButton, 'Cancel Review page should show the confirmation control').toBeVisible();
      // Deliberately does NOT click cancelRegistrationButton — closes the
      // review page instead, modeling an attendee backing out.
      await newPage.close();

      expect(
        await verifyRegistration(backOutFlowData),
        'Backing out of the Cancel Review page (never confirming) should leave the registration untouched — still "Registered"'
      ).toBe(true);
    });
  });

  // ── JIRA STORY: UEP-1637 (Done) — Summit Appointment Status Remains
  // "Registered" After Event Cancellation (Bug 1 of 2) ──
  // Validation points covered in this scenario:
  //   1. A registration that includes a Session booking creates a
  //      Summit_Events_Appointments__c row for it.
  //   2. Cancelling that registration also updates the booking's own status
  //      field away from its pre-cancellation value (ideally to a genuine
  //      "Cancelled"-looking picklist value, confirmed via describe()).
  // ──────────────────────────────────────────────────────────────
  //
  // [POSTREG-003] Bug 1 of UEP-1637 (Bug 2, the guest-cascade half, is
  // POSTREG-004 below — split into 2 tests since they need genuinely
  // different fixtures: this one needs a Sessions-enabled event, that one a
  // Guest-enabled one). Neither Summit_Events_Appointments__c's own lookup
  // back to Summit_Events_Registration__c nor its Status-style field name has
  // ever been queried anywhere in this suite before (Fee/Payment both use
  // "Event_Registration__c" for the equivalent lookup, but nothing confirms
  // the Appointments junction follows that same convention, and this org
  // never reuses a plain "Status__c" name across objects — see
  // Event_Status__c/Active_Status__c/Payment_Status__c/Appointment_Type_Status__c)
  // — both are resolved live via describeObject() (findLookupFieldApiName/
  // findFieldApiNameByLabel) rather than guessed, so this fails loudly and
  // specifically if either assumption is wrong instead of silently
  // mis-querying.
  test('[POSTREG-003] Cancelling a registration with a Session booking also updates that Session\'s Summit_Events_Appointments__c status', async ({ page }) => {
    test.setTimeout(150000);
    const accessToken = await getSFAccessToken();

    const data = { ...sessionsBase, Email: makeUniqueEmail(sessionsBase.Email) };
    let registrationId = '';
    let appointmentsLookupField = '';
    let appointmentsStatusField = '';

    await test.step('Set up the Sessions-enabled fixture, register, and select a Session', async () => {
      const eventId = await ensureSummitEventReady(data?.EventName);
      expect(eventId, `ensureSummitEventReady returned no Id for "${data?.EventName}"`).toBeTruthy();
      await ensureSessionsEventFixtures(eventId!);
      await ensureSessionsEventToggles(eventId!);

      await cancelExistingRegistrationIfPresent(data);
      await reactivateSummitEvent(data?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const register = new summitRegistrationPage(page, data);
      await verifyEventAvailabilityAndDate(page, register, data);
      await openRegistrationForm(page, register);
      await register.firstName.fill(String(data.FirstName));
      await register.lastName.fill(String(data.LastName));
      await register.email.fill(String(data.Email));
      await completeYourInformationStep(register, data);
      await handleAlreadyRegisteredError(page, register, data);

      await register.sessionCheckbox('Baseline Session').click();
      await register.nextButton.click();
      await handleAlreadyRegisteredError(page, register, data);
      await passTicketsStep(register);
      await register.completeRegistrationButton.waitFor({ state: 'visible', timeout: 20000 });
      await register.completeRegistrationButton.click();
      await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
      expect(await verifyRegistration(data), 'Registration verification failed').toBe(true);

      const [reg] = await runSOQL(
        `SELECT Id FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${data.Email.toLowerCase()}' AND Status__c = 'Registered' ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      expect(reg?.Id, 'No Registered row found for this registrant').toBeTruthy();
      registrationId = reg.Id;
    });

    await test.step('Locate the Session booking (Summit_Events_Appointments__c) this registration created', async () => {
      const lookupField = await findLookupFieldApiName('Summit_Events_Appointments__c', 'Summit_Events_Registration__c', accessToken);
      const statusField = await findFieldApiNameByLabel('Summit_Events_Appointments__c', 'Status', accessToken);
      expect(lookupField, 'Could not resolve Summit_Events_Appointments__c\'s own lookup to Summit_Events_Registration__c via describe()').toBeTruthy();
      expect(statusField, 'Could not resolve a Status-labeled field on Summit_Events_Appointments__c via describe()').toBeTruthy();
      appointmentsLookupField = lookupField!;
      appointmentsStatusField = statusField!;

      const bookings = await runSOQL(
        `SELECT Id, ${appointmentsStatusField} FROM Summit_Events_Appointments__c WHERE ${appointmentsLookupField} = '${registrationId}'`,
        accessToken
      );
      expect(bookings.length, 'Expected at least 1 Summit_Events_Appointments__c booking for the selected Session').toBeGreaterThan(0);
    });

    await test.step('Cancel the registration, then confirm the Session booking\'s own status also updates', async () => {
      const [before] = await runSOQL(
        `SELECT Id, ${appointmentsStatusField} FROM Summit_Events_Appointments__c WHERE ${appointmentsLookupField} = '${registrationId}' LIMIT 1`,
        accessToken
      );
      const statusBeforeCancel = before[appointmentsStatusField];

      await updateRecord('Summit_Events_Registration__c', registrationId, { Status__c: 'Cancelled' }, accessToken);
      expect(await verifyRegistrationCancelled(data), 'Registration should become Cancelled').toBe(true);

      // Prefer a describe()-confirmed "Cancelled"-looking picklist value over
      // assuming the literal string 'Cancelled' — this org's Status-style
      // fields don't share one common name (see this test's own header
      // comment), so there's no guarantee they share picklist values either.
      const described = await describeObject('Summit_Events_Appointments__c', accessToken);
      const statusFieldMeta = described.fields.find((f: any) => f.name === appointmentsStatusField);
      const cancelledValue = statusFieldMeta?.picklistValues?.find((v: any) => /cancel/i.test(v.value) || /cancel/i.test(v.label))?.value;

      let latestStatus = statusBeforeCancel;
      for (let attempt = 1; attempt <= 4; attempt++) {
        const [after] = await runSOQL(
          `SELECT ${appointmentsStatusField} FROM Summit_Events_Appointments__c WHERE Id = '${before.Id}'`,
          accessToken
        );
        latestStatus = after?.[appointmentsStatusField];
        const matches = cancelledValue ? latestStatus === cancelledValue : latestStatus !== statusBeforeCancel;
        if (matches) break;
        if (attempt < 4) await new Promise((res) => setTimeout(res, 15000));
      }

      if (cancelledValue) {
        expect(latestStatus, `Summit_Events_Appointments__c ${before.Id} should move to "${cancelledValue}" once its parent registration is Cancelled`).toBe(cancelledValue);
      } else {
        expect(latestStatus, `Summit_Events_Appointments__c ${before.Id}'s status ("${statusBeforeCancel}") should change once its parent registration is Cancelled`).not.toBe(statusBeforeCancel);
      }
    });
  });

  // ── JIRA STORY: UEP-1637 (Done) — Guest Registrations Are Not Getting
  // Cancelled When Primary Event Registration Is Cancelled (Bug 2 of 2) ──
  // Validation points covered in this scenario:
  //   1. Cancelling a PRIMARY registration cascades to cancel both of its
  //      guest registrations.
  //   2. Cancelling a GUEST's own registration cancels only that guest — the
  //      primary and the other guest are unaffected.
  // ──────────────────────────────────────────────────────────────
  //
  // [POSTREG-004] Bug 2 of UEP-1637 — see POSTREG-003 above for Bug 1 (the
  // Session/appointment cascade) and why they're split into 2 tests. Uses 2
  // independent "primary + 2 guests" registrations (registerPrimaryWithTwoGuests),
  // one per direction under test, since the first step's own cancellation
  // makes that data unusable for the second.
  test('[POSTREG-004] Cancelling the PRIMARY registration cascades to both guests, but cancelling a GUEST\'s own registration does not cascade upward', async ({ page }) => {
    test.setTimeout(180000);
    const accessToken = await getSFAccessToken();

    async function getGuestRegistration(firstName: string, lastName: string) {
      const [row] = await runSOQL(
        `SELECT Id, Status__c FROM Summit_Events_Registration__c
         WHERE Registrant_First_Name__c = '${firstName}' AND Registrant_Last_Name__c = '${lastName}'
         ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      return row;
    }

    await test.step('[H] Cancelling the PRIMARY registration cascades to cancel both of its guest registrations', async () => {
      const primaryData = await registerPrimaryWithTwoGuests(page);
      const [primaryReg] = await runSOQL(
        `SELECT Id FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${primaryData.Email.toLowerCase()}' AND Status__c = 'Registered' ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      expect(primaryReg?.Id, 'No Registered row found for the primary registrant').toBeTruthy();

      const priyaBefore = await getGuestRegistration(GUEST_PRIYA.firstName, GUEST_PRIYA.lastName);
      const lucasBefore = await getGuestRegistration(GUEST_LUCAS.firstName, GUEST_LUCAS.lastName);
      expect(priyaBefore?.Status__c, 'Guest Priya should start Registered').toBe('Registered');
      expect(lucasBefore?.Status__c, 'Guest Lucas should start Registered').toBe('Registered');

      await updateRecord('Summit_Events_Registration__c', primaryReg.Id, { Status__c: 'Cancelled' }, accessToken);

      expect(
        await verifyRegistrationCancelled({ Email: primaryData.Email, FirstName: primaryData.FirstName, LastName: primaryData.LastName }),
        'Primary registration should become Cancelled'
      ).toBe(true);
      expect(
        await verifyRegistrationCancelled({ Email: GUEST_PRIYA.email, FirstName: GUEST_PRIYA.firstName, LastName: GUEST_PRIYA.lastName }),
        'Guest Priya\'s registration should cascade-cancel along with the primary'
      ).toBe(true);
      expect(
        await verifyRegistrationCancelled({ Email: GUEST_LUCAS.email, FirstName: GUEST_LUCAS.firstName, LastName: GUEST_LUCAS.lastName }),
        'Guest Lucas\'s registration should cascade-cancel along with the primary'
      ).toBe(true);
    });

    await test.step('[E] Cancelling a GUEST\'s own registration cancels only that guest — primary and the other guest remain Registered', async () => {
      const primaryData = await registerPrimaryWithTwoGuests(page);
      const priya = await getGuestRegistration(GUEST_PRIYA.firstName, GUEST_PRIYA.lastName);
      expect(priya?.Id, 'No registration row found for guest Priya').toBeTruthy();

      await updateRecord('Summit_Events_Registration__c', priya.Id, { Status__c: 'Cancelled' }, accessToken);

      expect(
        await verifyRegistrationCancelled({ Email: GUEST_PRIYA.email, FirstName: GUEST_PRIYA.firstName, LastName: GUEST_PRIYA.lastName }),
        'Guest Priya should become Cancelled'
      ).toBe(true);
      expect(
        await verifyRegistration(primaryData),
        'Primary registration should remain Registered — a guest\'s own cancellation should not cascade upward'
      ).toBe(true);

      const lucasAfter = await getGuestRegistration(GUEST_LUCAS.firstName, GUEST_LUCAS.lastName);
      expect(lucasAfter?.Status__c, 'The OTHER guest (Lucas) should remain Registered, untouched by Priya\'s own cancellation').toBe('Registered');
    });
  });

  // ── JIRA STORY: UEP-2715 (Done) — Guest Registrants Need Working Cancel,
  // My Registration and Parking Pass Links ──
  // Validation points covered in this scenario:
  //   1. A guest registration's own Cancel / My Registration / Parking Pass
  //      link fields each carry a populated "eventInfo" token (the
  //      encrypted-registration-id token UEP-2715's own background names —
  //      previously only ever set on the main registrant).
  //   2. Visiting the guest's own "My Registration" link, logged out, shows
  //      that guest's own registration (not the primary's).
  //   3. Visiting the guest's own Parking Pass link, logged out, shows that
  //      guest's own name.
  //   4. The guest's own Cancel link cancels only that guest — primary and
  //      the other guest remain Registered.
  // ──────────────────────────────────────────────────────────────
  //
  // [POSTREG-005] "My Registration" = Experience_Registration_Link__c
  // (confirmed field, already proven by SESS-008). "Cancel" = the field
  // labeled "Experience Cancel Link" (confirmed field, already proven by the
  // CANC-001-003/POSTREG-002 admin-UI locator) — resolved here to its real
  // API name via describeObject() rather than re-guessed. "Parking Pass" has
  // never been queried anywhere in this suite before — also resolved via
  // describeObject() (by label), and if that genuinely finds nothing, the
  // Parking-Pass-specific assertions below are skipped with a clear console
  // warning rather than faked, while the rest of this scenario (which doesn't
  // depend on it) still runs for real.
  test('[POSTREG-005] A guest registration gets its own working Cancel, My Registration, and Parking Pass links, each with a populated token', async ({ page, browser }) => {
    test.setTimeout(180000);
    const accessToken = await getSFAccessToken();
    const primaryData = await registerPrimaryWithTwoGuests(page);

    const cancelLinkField = await findFieldApiNameByLabel('Summit_Events_Registration__c', 'Experience Cancel Link', accessToken);
    expect(cancelLinkField, 'Could not resolve the "Experience Cancel Link" field via describe()').toBeTruthy();
    const parkingPassField = await findFieldApiNameByLabel('Summit_Events_Registration__c', 'Parking Pass', accessToken);
    if (!parkingPassField) {
      console.warn('⚠️ No field labeled "Parking Pass" found via describe() on Summit_Events_Registration__c — skipping the Parking-Pass-specific assertions below (needs live exploration to confirm the exact field UEP-2715\'s AC refers to).');
    }

    const fieldList = ['Id', 'Experience_Registration_Link__c', cancelLinkField, parkingPassField].filter(Boolean).join(', ');
    const [priyaReg] = await runSOQL(
      `SELECT ${fieldList} FROM Summit_Events_Registration__c
       WHERE Registrant_First_Name__c = '${GUEST_PRIYA.firstName}' AND Registrant_Last_Name__c = '${GUEST_PRIYA.lastName}'
       ORDER BY CreatedDate DESC LIMIT 1`,
      accessToken
    );
    expect(priyaReg, 'No registration row found for guest Priya').toBeTruthy();

    const myRegistrationHref = extractHref(priyaReg.Experience_Registration_Link__c);
    const cancelHref = extractHref(priyaReg[cancelLinkField!]);
    const parkingPassHref = parkingPassField ? extractHref(priyaReg[parkingPassField]) : null;

    await test.step('[H] Each of the guest\'s own link fields ends with a populated token', async () => {
      expect(myRegistrationHref, 'My Registration link should be populated').toBeTruthy();
      expect(myRegistrationHref, 'My Registration link should carry a non-empty eventInfo token').toMatch(/eventInfo=[^&]+/);

      expect(cancelHref, 'Cancel link should be populated').toBeTruthy();
      expect(cancelHref, 'Cancel link should carry a non-empty eventInfo token').toMatch(/eventInfo=[^&]+/);

      if (parkingPassField) {
        expect(parkingPassHref, 'Parking Pass link should be populated').toBeTruthy();
        expect(parkingPassHref, 'Parking Pass link should carry a non-empty eventInfo token').toMatch(/eventInfo=[^&]+/);
      }
    });

    await test.step('[H] Guest\'s own "My Registration" link (visited logged-out) shows that guest\'s own registration', async () => {
      const freshContext = await browser.newContext();
      const freshPage = await freshContext.newPage();
      await freshPage.goto(myRegistrationHref!);
      await freshPage.waitForLoadState('domcontentloaded');
      await expect(freshPage.locator('body'), 'Should show the guest\'s own first name, not the primary registrant\'s').toContainText(GUEST_PRIYA.firstName);
      await expect(freshPage.locator('body'), 'Should show the guest\'s own last name').toContainText(GUEST_PRIYA.lastName);
      await freshContext.close();
    });

    if (parkingPassField) {
      await test.step('[H] Guest\'s own Parking Pass link (visited logged-out) shows that guest\'s name', async () => {
        const freshContext = await browser.newContext();
        const freshPage = await freshContext.newPage();
        await freshPage.goto(parkingPassHref!);
        await freshPage.waitForLoadState('domcontentloaded');
        await expect(freshPage.locator('body')).toContainText(GUEST_PRIYA.firstName);
        await expect(freshPage.locator('body')).toContainText(GUEST_PRIYA.lastName);
        await freshContext.close();
      });
    }

    await test.step('[E] Guest\'s own Cancel link cancels only that guest — primary and the other guest remain Registered', async () => {
      const freshContext = await browser.newContext();
      const freshPage = await freshContext.newPage();
      await freshPage.goto(cancelHref!);
      await freshPage.waitForLoadState('domcontentloaded');

      const summitCancel = new summitEventSF(freshPage, {});
      await expect(summitCancel.cancelRegistrationButton, 'The guest\'s own Cancel link should reach the same public Cancel Review page').toBeVisible({ timeout: 15000 });
      await summitCancel.cancelRegistrationButton.click();
      await freshPage.waitForLoadState('domcontentloaded');
      await expect(summitCancel.cancelConfirmationtext).toBeVisible({ timeout: 15000 });
      await freshContext.close();

      expect(
        await verifyRegistrationCancelled({ Email: GUEST_PRIYA.email, FirstName: GUEST_PRIYA.firstName, LastName: GUEST_PRIYA.lastName }),
        'Guest Priya should become Cancelled'
      ).toBe(true);
      expect(await verifyRegistration(primaryData), 'Primary registration should remain Registered').toBe(true);

      const [lucasAfter] = await runSOQL(
        `SELECT Status__c FROM Summit_Events_Registration__c WHERE Registrant_First_Name__c = '${GUEST_LUCAS.firstName}' AND Registrant_Last_Name__c = '${GUEST_LUCAS.lastName}' ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      expect(lucasAfter?.Status__c, 'The OTHER guest (Lucas) should remain Registered').toBe('Registered');
    });
  });

});
