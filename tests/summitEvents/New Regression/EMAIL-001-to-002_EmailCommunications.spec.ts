import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { tag, label } from 'allure-js-commons';
import { loginSF } from '../../../utils/auth';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { createRecord, updateRecord, deleteRecord, runSOQL, runToolingQuery } from '../../../utils/apiHelper';
import { getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// EMAIL-003/004's own dedicated fixture — deliberately the same lightweight
// "Free Event Automation" row HOME-001..006 already uses (no Donation/Guest/
// Session richness needed here, just an Event + one Instance to attach
// throwaway Registration records to via the API).
const emailFixtureBase = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

// [EMAIL-001] .. [EMAIL-002]. No email-delivery verification infrastructure
// exists anywhere in this suite (no inbox polling, no SFMC API access) — the
// confirmation-email-related UI checks that ARE achievable without actual
// email access live in REG-013/REG-014 instead (page notification text,
// "Return to Portal" link).
test.describe('Email Communications', () => {

  // ── JIRA STORY: UEP-150 (PPV, not Done) — Event Registration Email Confirmation ──
  // Validation points: NOT AUTOMATED. No email-composition admin UI has been
  // explored in this suite (SFMC/marketing-cloud tooling, not a page on the
  // public Experience Cloud site) and verifying delivery needs inbox/SFMC
  // access this suite doesn't have.
  // ──────────────────────────────────────────────────────────────
  //
  // Jira cross-check (UEP-150, "Event Registration Email Confirmation", still
  // in PPV as of 2026-11-12 — not actually Done): this tracker description
  // ("compose a custom email... confirm it sends") doesn't map to a single
  // story with that AC anywhere in UEP — it reads as the general SFMC
  // confirmation-email capability, which is admin/marketing-cloud tooling
  // with no UI surfaced inside the Summit Experience Cloud site this suite
  // automates. Genuinely outside this suite's reach without SFMC credentials.
  test('[EMAIL-001] Staff can compose a custom email to event participants and confirm it sends with the customized content intact', async () => {
    test.skip(true, 'No email-composition admin UI has been explored anywhere in this suite (this is SFMC/marketing-cloud tooling, not a page on the public Experience Cloud site this suite automates), and verifying delivery needs inbox/SFMC access this suite doesn\'t have.');
  });

  // ── JIRA STORY: UEP-1884 (Done) — Event Registration Email Alert ──
  // Validation points: NOT AUTOMATED (confirmed working in prod via QA sign-
  // off instead). BCC configuration/delivery is entirely SFMC-side with no
  // UI on the public registration flow — needs inbox polling or SFMC API
  // access this suite doesn't have.
  // ──────────────────────────────────────────────────────────────
  //
  // Jira cross-check (UEP-1884, Done 2026-10-28): confirmed working in prod
  // via QA's own comment ("Business users are able to receive BCCs of reg
  // emails"). The BCC address is admin-configured server-side (SFMC-side,
  // synced from CRM per UEP-2070/2416) with no UI on the public registration
  // flow this suite touches to configure or verify it from — confirming the
  // alert actually arrived needs the same inbox/SFMC access EMAIL-001 does.
  test('[EMAIL-002] Enabling the registration email alert option on an event sends alert emails as registrations occur', async () => {
    test.skip(true, 'UEP-1884 is Done and confirmed working in prod (QA: "Business users are able to receive BCCs of reg emails"), but the BCC configuration and delivery are entirely SFMC-side with no UI on the public registration flow this suite automates — needs inbox polling or SFMC API access not currently available to verify delivery.');
  });

  // EMAIL-003/004 below are genuinely different from EMAIL-001/002 above:
  // they check STORED FIELD VALUES AND RECORD FLAGS on Summit_Events__c /
  // Summit_Events_Registration__c via the REST API — never an inbox, never
  // SFMC. UEP-2416's own Jira text confirms the exact mechanism: "Two BCC
  // fields already exist on Summit Events Registration that will be synced
  // to sfmc for email send" (BCC_Transactional_Emails__c /
  // BCC_Transactional_Email_Statuses__c) plus a new Event-level field the
  // story adds a flow to populate from. None of that requires reading a
  // delivered email — it's all reachable and verifiable purely via API.

  test.afterAll(async () => {
    await markSummitEventDraft(emailFixtureBase?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(emailFixtureBase?.EventName);
    expect(eventId).toBeTruthy();
  });

  // ── JIRA STORY: UEP-2416 (Done) — BCC Transactional Emails on Event ──
  // Validation points covered in this scenario:
  //   1. [H] A valid, ';'-separated BCC address list set on the Event saves
  //      and copies down to a brand-new Summit Events Registration created
  //      against that Event/Instance, together with a confirmed default
  //      BCC_Transactional_Email_Statuses__c set.
  //   2. [E] Changing the Event's BCC value afterward does NOT retroactively
  //      change an already-created Registration's own stored BCC value.
  //   3. [N] Blank is allowed on the Event's BCC field.
  //   4. [N] CONFIRMED FAILING — a malformed (non-email-shaped) address is
  //      NOT blocked by any validation rule at the API layer.
  //   5. [N] CONFIRMED FAILING — a "Hosted Registrant" guest sub-registration
  //      does not stay blank; it gets the exact same BCC copy as its host.
  // ──────────────────────────────────────────────────────────────
  //
  // All field API names and the copy-down mechanism below were confirmed
  // live on ueptest 2026-12-08 — not guessed — via describeObject plus a
  // direct create/update/delete probe cycle against "All Features Event
  // Automation" and "Guest Registration Event" (both fully cleaned up/
  // reverted afterward; see this test's own try/finally for the same
  // discipline). Two real, reproducible mismatches against UEP-2416's own
  // scenario text came out of that probe — pinned here via test.fail().
  //
  // "Guest Event Automation" (what GUEST-001-to-005 exercises) and "Guest
  // Registration Event" are TWO DIFFERENT guest mechanisms in this org,
  // confirmed live: the former stores guest details inline as a JSON blob
  // (Guest_JSON__c) on the PRIMARY's own Registration record — there is no
  // separate "Guest registration" record there at all to check a BCC field
  // on. Guest_Host__c / Guest_Host_Status__c = 'Hosted registrant' is the
  // ONLY mechanism in this org that creates a genuinely separate Summit
  // Events Registration record for a guest — confirmed live via 10 real
  // existing rows using it (all consistently BCC-blank, but — confirmed by
  // this test's own live create — only because their source Events' own BCC
  // field also happened to be blank at the time, not because the mechanism
  // itself excludes guest rows). That's the mechanism UEP-2416's "Guest
  // registration" scenario text must be describing, so that's what this test
  // is built against.
  test('[EMAIL-003] BCC Transactional Emails: a valid address list saves and copies to a new Registration without retroactively updating it later, blank is allowed, but (confirmed live) a malformed address is not blocked and a Hosted-Registrant guest row is not left blank', async () => {
    test.fail(true, 'Org-side, confirmed live 2026-12-08 against UEP-2416\'s own AC: (1) Summit_Events__c.zBU_BCC_Transactional_Emails__c has no validation rule rejecting a malformed address at the API layer ("blocked with a message naming it" never happens); (2) a Hosted-Registrant guest sub-registration (Guest_Host_Status__c=\'Hosted registrant\') receives the exact same BCC copy as its host instead of staying blank ("only the primary gets the copy" does not hold).');
    await tag('known-issue');
    await label('knownIssue', 'EMAIL-003: malformed BCC address accepted with no validation rule; Hosted-Registrant guest row is not left blank');

    const accessToken = await getSFAccessToken();
    const [event] = await runSOQL(
      `SELECT Id, zBU_BCC_Transactional_Emails__c FROM Summit_Events__c WHERE Event_Name__c = '${emailFixtureBase.EventName}' LIMIT 1`,
      accessToken
    );
    expect(event, `"${emailFixtureBase.EventName}" was not found`).toBeTruthy();
    const originalBcc = event.zBU_BCC_Transactional_Emails__c;

    const [instance] = await runSOQL(
      `SELECT Id FROM Summit_Events_Instance__c WHERE Event__c = '${event.Id}' LIMIT 1`,
      accessToken
    );
    expect(instance, 'No Instance found for the fixture event').toBeTruthy();

    const createdRegistrationIds: string[] = [];
    const firstBccValue = 'coordinator1@bu.edu;coordinator2@bu.edu';

    try {
      await test.step('[H] A valid, \';\'-separated BCC list saves on the Event and copies down (with a confirmed default Statuses set) to a brand-new Registration', async () => {
        await updateRecord('Summit_Events__c', event.Id, { zBU_BCC_Transactional_Emails__c: firstBccValue }, accessToken);

        const regId = await createRecord('Summit_Events_Registration__c', {
          Event__c: event.Id,
          Event_Instance__c: instance.Id,
          Registrant_Email__c: `email003.primary.${Date.now()}@example.com`,
          Registrant_First_Name__c: 'Email003',
          Registrant_Last_Name__c: 'Primary',
          Status__c: 'Registered',
        }, accessToken);
        createdRegistrationIds.push(regId);

        const [reg] = await runSOQL(
          `SELECT BCC_Transactional_Emails__c, BCC_Transactional_Email_Statuses__c FROM Summit_Events_Registration__c WHERE Id = '${regId}'`,
          accessToken
        );
        expect(reg.BCC_Transactional_Emails__c, 'New Registration should inherit the Event\'s BCC address list').toBe(firstBccValue);
        // Confirmed live 2026-12-08: a brand-new Registration's own Statuses
        // multi-select defaults to exactly this 2-value set every time,
        // regardless of how many statuses the picklist itself offers
        // (Started/In Progress/Attended/Cancelled/Rescheduled/No-Show are
        // never included by default).
        expect(reg.BCC_Transactional_Email_Statuses__c, 'New Registration should get the confirmed default BCC_Transactional_Email_Statuses__c set').toBe('Registered;Confirmed');
      });

      await test.step('[E] Changing the Event\'s BCC value afterward does NOT retroactively change the already-created Registration\'s own stored value', async () => {
        await updateRecord('Summit_Events__c', event.Id, { zBU_BCC_Transactional_Emails__c: 'coordinator3@bu.edu' }, accessToken);

        const [regAfterEventChange] = await runSOQL(
          `SELECT BCC_Transactional_Emails__c FROM Summit_Events_Registration__c WHERE Id = '${createdRegistrationIds[0]}'`,
          accessToken
        );
        expect(regAfterEventChange.BCC_Transactional_Emails__c, 'Existing Registration\'s own BCC value should NOT retroactively change').toBe(firstBccValue);
      });

      await test.step('[N] Blank IS allowed on the Event\'s BCC field (matches AC)', async () => {
        await updateRecord('Summit_Events__c', event.Id, { zBU_BCC_Transactional_Emails__c: null }, accessToken);
        const [afterBlank] = await runSOQL(
          `SELECT zBU_BCC_Transactional_Emails__c FROM Summit_Events__c WHERE Id = '${event.Id}'`,
          accessToken
        );
        expect(afterBlank.zBU_BCC_Transactional_Emails__c, 'Blanking out the BCC field should be accepted').toBeFalsy();
      });

      // The two known-broken checks below each run their own full
      // create/assert cycle and swallow their own failure into
      // knownIssueErrors, rather than the usual single test.step-throws-and-
      // halts-the-rest pattern — deliberately, so BOTH get genuine
      // independent regression coverage every run (instead of the 2nd one
      // going unexecuted once the 1st already threw). The combined expect()
      // at the end is what actually trips test.fail() above.
      const knownIssueErrors: string[] = [];

      await test.step('Known-broken: a malformed (non-email-shaped) address should be blocked, but is not', async () => {
        try {
          await updateRecord('Summit_Events__c', event.Id, { zBU_BCC_Transactional_Emails__c: 'not-a-valid-email-address' }, accessToken);
          const [afterMalformed] = await runSOQL(
            `SELECT zBU_BCC_Transactional_Emails__c FROM Summit_Events__c WHERE Id = '${event.Id}'`,
            accessToken
          );
          expect(afterMalformed.zBU_BCC_Transactional_Emails__c, 'UEP-2416 AC: a malformed BCC address should be blocked with a validation message').not.toBe('not-a-valid-email-address');
        } catch (e: any) {
          knownIssueErrors.push(`Malformed BCC address was accepted, not blocked: ${e.message}`);
        }
      });

      await test.step('Known-broken: a Hosted-Registrant guest sub-registration should stay blank, but gets the same BCC copy as its host', async () => {
        try {
          await updateRecord('Summit_Events__c', event.Id, { zBU_BCC_Transactional_Emails__c: firstBccValue }, accessToken);

          const hostId = await createRecord('Summit_Events_Registration__c', {
            Event__c: event.Id,
            Event_Instance__c: instance.Id,
            Registrant_Email__c: `email003.host.${Date.now()}@example.com`,
            Registrant_First_Name__c: 'Email003',
            Registrant_Last_Name__c: 'Host',
            Status__c: 'Registered',
          }, accessToken);
          createdRegistrationIds.push(hostId);

          const guestId = await createRecord('Summit_Events_Registration__c', {
            Event__c: event.Id,
            Event_Instance__c: instance.Id,
            Guest_Host__c: hostId,
            Guest_Host_Status__c: 'Hosted registrant',
            Registrant_Email__c: `email003.guest.${Date.now()}@example.com`,
            Registrant_First_Name__c: 'Email003',
            Registrant_Last_Name__c: 'Guest',
            Status__c: 'Registered',
          }, accessToken);
          createdRegistrationIds.push(guestId);

          const [guestReg] = await runSOQL(
            `SELECT BCC_Transactional_Emails__c FROM Summit_Events_Registration__c WHERE Id = '${guestId}'`,
            accessToken
          );
          expect(guestReg.BCC_Transactional_Emails__c, 'UEP-2416 AC: a Guest registration\'s BCC field should stay blank — only the primary should get the copy').toBeFalsy();
        } catch (e: any) {
          knownIssueErrors.push(`Hosted-Registrant guest row's BCC field was populated, not left blank: ${e.message}`);
        }
      });

      expect(knownIssueErrors, 'Known live issues found against UEP-2416\'s own AC (see messages) — this is what test.fail() above expects').toEqual([]);
    } finally {
      for (const id of createdRegistrationIds) {
        await deleteRecord('Summit_Events_Registration__c', id, accessToken).catch(() => {});
      }
      await updateRecord('Summit_Events__c', event.Id, { zBU_BCC_Transactional_Emails__c: originalBcc ?? null }, accessToken);
    }
  });

  // ── JIRA STORY: UEP-2409 (Done) — Include in Email Content fields ──
  // Validation points covered in this scenario:
  //   1. [H] 3 new fields exist on the Event with the correct type (a
  //      checkbox + 2 URL fields) and are editable/readable via the API; the
  //      checkbox and both URL fields' labels render on the staff admin
  //      record page.
  //   2. [E] CONFIRMED FAILING — field history/audit trail is NOT actually
  //      tracked on the checkbox, despite Summit_Events__c itself having
  //      object-level field history tracking enabled.
  //   3. [E] A brand-new Event (no override) defaults the checkbox to
  //      unticked/false.
  // ──────────────────────────────────────────────────────────────
  //
  // Field API names confirmed live on ueptest 2026-12-08 via describeObject
  // (not guessed): zBU_Include_In_Email_Content__c (checkbox, labeled
  // "Include in Email Content", default false), zBU_Event_Details_URL__c
  // (url, labeled "Event Details URL"), zBU_Event_Registration_URL__c (url,
  // labeled "Event Registration URL") — matching UEP-2409's own text exactly
  // ("adds 3 new fields... the links the email needs"). Help text CONTENT
  // isn't verified here — describeObject's REST response used to confirm
  // these field names doesn't surface inlineHelpText the way this probe
  // called it, so only field presence/labels/type are asserted, not the
  // exact help copy; flagged here rather than guessed.
  //
  // The history-tracking check uses the Tooling API's FieldDefinition object
  // (confirmed live 2026-12-08: IsFieldHistoryTracked = false for this field,
  // while EntityDefinition.IsFieldHistoryTracked = true for Summit_Events__c
  // itself) — the same Tooling API apiHelper.ts already exposes for PAY-012.
  test('[EMAIL-004] Include in Email Content: the checkbox + 2 URL fields exist with the right types and render on the admin record page, a new Event defaults the checkbox unticked, but (confirmed live) field history is not actually tracked on it', async ({ page }) => {
    test.fail(true, 'Org-side, confirmed live 2026-12-08 via the Tooling API: Summit_Events__c.zBU_Include_In_Email_Content__c has FieldDefinition.IsFieldHistoryTracked = false, even though Summit_Events__c itself has object-level field history tracking enabled — UEP-2409\'s own AC ("Field history/audit trail is tracked on the checkbox") does not hold.');
    await tag('known-issue');
    await label('knownIssue', 'EMAIL-004: zBU_Include_In_Email_Content__c has field history tracking disabled, contradicting its own AC');

    const accessToken = await getSFAccessToken();
    const [event] = await runSOQL(
      `SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${emailFixtureBase.EventName}' LIMIT 1`,
      accessToken
    );
    expect(event, `"${emailFixtureBase.EventName}" was not found`).toBeTruthy();

    let createdDraftEventId: string | null = null;

    try {
      await test.step('[H] The checkbox and both URL fields save, read back correctly, and their labels render on the staff admin record page', async () => {
        await updateRecord('Summit_Events__c', event.Id, {
          zBU_Include_In_Email_Content__c: true,
          zBU_Event_Details_URL__c: 'https://bostonuniversity-b--ueptest.sandbox.my.site.com/engage/events/detail?instanceId=a3RVZ000000Sh5F2AS',
          zBU_Event_Registration_URL__c: 'https://bostonuniversity-b--ueptest.sandbox.my.site.com/engage/events/register?instanceId=a3RVZ000000Sh5F2AS',
        }, accessToken);

        const [saved] = await runSOQL(
          `SELECT zBU_Include_In_Email_Content__c, zBU_Event_Details_URL__c, zBU_Event_Registration_URL__c FROM Summit_Events__c WHERE Id = '${event.Id}'`,
          accessToken
        );
        expect(saved.zBU_Include_In_Email_Content__c, 'Checkbox should save as ticked').toBe(true);
        expect(saved.zBU_Event_Details_URL__c, 'Event Details URL should save').toContain('/engage/events/detail');
        expect(saved.zBU_Event_Registration_URL__c, 'Event Registration URL should save').toContain('/engage/events/register');

        await loginSF(page);
        await page.waitForLoadState('domcontentloaded');
        await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events__c/${event.Id}/view`);
        await page.waitForLoadState('domcontentloaded');
        await expect(page.getByText('Include in Email Content', { exact: true }), 'Checkbox label should render on the admin record page').toBeVisible({ timeout: 15000 });
        await expect(page.getByText('Event Details URL', { exact: true }), 'Event Details URL label should render on the admin record page').toBeVisible();
        await expect(page.getByText('Event Registration URL', { exact: true }), 'Event Registration URL label should render on the admin record page').toBeVisible();
      });

      await test.step('[E] A brand-new Event (no override) defaults the checkbox to unticked/false', async () => {
        // Minimal field set (Name/Event_Name__c/Event_Status__c=Draft + a
        // valid date window) — mirrors SETUP-001's own negative-test event,
        // confirmed live there to save fine as Draft with no other fields.
        const draftName = `Email Content Default Check ${Date.now()}`;
        const start = new Date(); start.setDate(start.getDate() + 15);
        const end = new Date(start); end.setMonth(end.getMonth() + 1);
        createdDraftEventId = await createRecord('Summit_Events__c', {
          Name: draftName,
          Event_Name__c: draftName,
          Event_Status__c: 'Draft',
          Start_Date__c: start.toISOString().slice(0, 10),
          End_Date__c: end.toISOString().slice(0, 10),
        }, accessToken);

        const [freshEvent] = await runSOQL(
          `SELECT zBU_Include_In_Email_Content__c FROM Summit_Events__c WHERE Id = '${createdDraftEventId}'`,
          accessToken
        );
        expect(freshEvent.zBU_Include_In_Email_Content__c, 'A brand-new Event should default this checkbox to unticked').toBe(false);
      });

      await test.step('Known-broken: field history/audit trail should be tracked on the checkbox, but is not', async () => {
        const [fieldDef] = await runToolingQuery(
          `SELECT IsFieldHistoryTracked FROM FieldDefinition WHERE EntityDefinition.QualifiedApiName = 'Summit_Events__c' AND QualifiedApiName = 'zBU_Include_In_Email_Content__c'`,
          accessToken
        );
        expect(fieldDef?.IsFieldHistoryTracked, 'UEP-2409 AC: field history/audit trail should be tracked on this checkbox').toBe(true);
      });
    } finally {
      if (createdDraftEventId) {
        await deleteRecord('Summit_Events__c', createdDraftEventId, accessToken).catch(() => {});
      }
      await updateRecord('Summit_Events__c', event.Id, {
        zBU_Include_In_Email_Content__c: false,
        zBU_Event_Details_URL__c: null,
        zBU_Event_Registration_URL__c: null,
      }, accessToken).catch(() => {});
    }
  });

});
