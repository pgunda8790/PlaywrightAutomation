import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { createRecord, updateRecord, deleteRecord, runSOQL, describeObject } from '../../../utils/apiHelper';
import { ensureSummitEventReady, markSummitEventDraft, reactivateSummitEvent, createSummitEventInstance } from '../../../utils/summitHelpers/summitEventSetupHelper';

// apiHelper's createRecord/updateRecord rethrow the raw axios error, whose
// own .message is a generic "Request failed with status code 400" — the
// real Salesforce validation-rule text lives in error.response.data[0].message.
// Confirms the call actually failed AND that it failed for the expected
// reason, not just "something, anything, went wrong".
async function expectSalesforceRejection(promise: Promise<any>, messagePattern: RegExp) {
  try {
    await promise;
    throw new Error('Expected the Salesforce API call to be rejected, but it succeeded.');
  } catch (e: any) {
    const sfMessage = e.response?.data?.[0]?.message;
    expect(sfMessage, `Expected a Salesforce validation message matching ${messagePattern}, got: ${JSON.stringify(e.response?.data ?? e.message)}`).toMatch(messagePattern);
  }
}

// Consolidates SETUP-001, SETUP-003, SETUP-004, SETUP-005 — every one of
// them had zero spec file before this (the whole "Event Setup" functional
// area was never scaffolded). SETUP-002 is deliberately not here — it was
// already covered elsewhere, not part of this gap. All built against one
// dedicated "Event Setup Automation" fixture (Event_Fee__c=100, so the
// Cost-Center-required-on-Active rule in SETUP-001 is actually exercised
// rather than a no-op on a free event). Every behavior asserted across all
// four cases was confirmed live before being written — including one
// correction to a previously-documented assumption: the "Cost Center Code
// required" rule turned out to be scoped to Event_Status__c='Active'
// specifically (a Draft event with the same fee and no code saves fine),
// not a blanket rule as an older code comment in summitEventSetupHelper.ts
// had assumed.
const FIXTURE_EVENT_NAME = 'Event Setup Automation';

test.describe('Event Setup', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(FIXTURE_EVENT_NAME);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(FIXTURE_EVENT_NAME);
    expect(eventId, `ensureSummitEventReady returned no Id for "${FIXTURE_EVENT_NAME}"`).toBeTruthy();
  });

  // ── JIRA STORY: UEP-1896 + UEP-225 + UEP-227 + UEP-1905 + UEP-1914 (all Done)
  // — Core Event Section, hierarchy date validation, Cost Center inheritance,
  // Region/Area + Responsible Department picklists ──
  // Validation points covered in this scenario:
  //   1. Core Section defaults (Event Type, Status, Template, Location Type,
  //      Currency, Multi-Level flag, Cost Center Code, Fee) save and read
  //      back correctly.
  //   2. Cost Center Code is required before an Active event can charge a
  //      fee, but NOT for a Draft one with the same fee.
  //   3. An Instance's Start/End Date must fall within its parent Event's
  //      window; a Session (Appointment Type) outside its parent Event's
  //      window is likewise rejected.
  //   4. Cost Center Code inherits from the parent Event at both the
  //      Instance and Session level when no override is set, and an
  //      override takes effect once set.
  //   5. The Area picklist is disabled until Region has a value, then
  //      enables and narrows to only that Region's valid Areas; Region,
  //      Area, and Responsible Department all save and persist correctly.
  // ──────────────────────────────────────────────────────────────
  test('[SETUP-001] Core Section fields/defaults, hierarchy-level date validation, Cost Center inheritance, and Region/Area + Responsible Department picklists all save and display correctly', async ({ page }) => {
    test.setTimeout(180000);
    const accessToken = await getSFAccessToken();

    const [event] = await runSOQL(
      `SELECT Id, Event_Type__c, Event_Status__c, Template__c, Location_Type__c, zBU_Currency__c,
              Multi_Level_Event__c, Start_Date__c, End_Date__c, zBU_Cost_Center_Code__c, Event_Fee__c
       FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );
    expect(event, `"${FIXTURE_EVENT_NAME}" was not found`).toBeTruthy();
    const eventId = event.Id;

    await test.step('Core Section: shared defaults saved and read back correctly', async () => {
      expect(event.Event_Type__c).toBe('Visit');
      expect(event.Event_Status__c).toBe('Active');
      expect(event.Template__c).toBe('GeneralSLDS');
      expect(event.Location_Type__c).toBe('Online');
      expect(event.zBU_Currency__c).toBe('USD');
      expect(event.Multi_Level_Event__c).toBe(false);
      expect(event.zBU_Cost_Center_Code__c).toBeTruthy();
      expect(Number(event.Event_Fee__c)).toBeGreaterThan(0);
    });

    await test.step('Core Section required field: Cost Center Code is required before an Active event can charge a fee, but not for a Draft one', async () => {
      const activeName = `Setup Negative Active ${Date.now()}`;
      await expectSalesforceRejection(
        createRecord('Summit_Events__c', {
          Name: activeName,
          Event_Name__c: activeName,
          Event_Status__c: 'Active',
          Event_Fee__c: 50,
          Start_Date__c: event.Start_Date__c,
          End_Date__c: event.End_Date__c,
        }, accessToken),
        /Cost Center Code is required/
      );

      const draftName = `Setup Negative Draft ${Date.now()}`;
      const draftId = await createRecord('Summit_Events__c', {
        Name: draftName,
        Event_Name__c: draftName,
        Event_Status__c: 'Draft',
        Event_Fee__c: 50,
        Start_Date__c: event.Start_Date__c,
        End_Date__c: event.End_Date__c,
      }, accessToken);
      expect(draftId, 'A Draft event with a fee and no Cost Center Code should save successfully').toBeTruthy();
      await deleteRecord('Summit_Events__c', draftId, accessToken);
    });

    await test.step('Start/End Date validation — Instance must fall within the parent Event window', async () => {
      const [instance] = await runSOQL(
        `SELECT Id FROM Summit_Events_Instance__c WHERE Event__c = '${eventId}' LIMIT 1`,
        accessToken
      );
      expect(instance, 'No Instance found for the fixture event').toBeTruthy();

      const beforeWindow = new Date(new Date(event.Start_Date__c).getTime() - 10 * 24 * 60 * 60 * 1000)
        .toISOString().slice(0, 10);

      await expectSalesforceRejection(
        updateRecord('Summit_Events_Instance__c', instance.Id, { Instance_End_Date__c: beforeWindow }, accessToken),
        /Instance End Date must fall between the parent event's Start Date and End Date/
      );
    });

    await test.step('Start/End Date validation — Session (Appointment Type) must fall within the parent Event window', async () => {
      const outsideDate = new Date(new Date(event.Start_Date__c).getTime() - 10 * 24 * 60 * 60 * 1000)
        .toISOString().slice(0, 10);

      await expectSalesforceRejection(
        createRecord('Summit_Events_Appointment_Type__c', {
          Title__c: 'Setup Out Of Window Test',
          Summit_Events__c: eventId,
          Appointment_Type_Status__c: 'Active',
          Start_Date__c: outsideDate,
          End_Date__c: outsideDate,
        }, accessToken),
        /Session Start and End dates must fall within the parent Event's Start and End dates/
      );
    });

    await test.step('Cost Center Code inheritance/override — Instance level', async () => {
      const [instance] = await runSOQL(
        `SELECT Id, zBU_Cost_Center_Code_Override__c, zBU_Cost_Center_Code_Effective__c
         FROM Summit_Events_Instance__c WHERE Event__c = '${eventId}' LIMIT 1`,
        accessToken
      );
      expect(instance.zBU_Cost_Center_Code_Override__c, 'Fixture Instance should start with no override').toBeFalsy();
      expect(instance.zBU_Cost_Center_Code_Effective__c, 'With no override, Effective should inherit the Event\'s Cost Center Code')
        .toBe(event.zBU_Cost_Center_Code__c);

      await updateRecord('Summit_Events_Instance__c', instance.Id, { zBU_Cost_Center_Code_Override__c: 'INSTANCEOVERRIDE' }, accessToken);
      const [afterOverride] = await runSOQL(
        `SELECT zBU_Cost_Center_Code_Effective__c FROM Summit_Events_Instance__c WHERE Id = '${instance.Id}'`,
        accessToken
      );
      expect(afterOverride.zBU_Cost_Center_Code_Effective__c, 'With an override set, Effective should use the override value').toBe('INSTANCEOVERRIDE');

      await updateRecord('Summit_Events_Instance__c', instance.Id, { zBU_Cost_Center_Code_Override__c: null }, accessToken);
    });

    await test.step('Cost Center Code inheritance/override — Session (Appointment Type) level', async () => {
      const validId = await createRecord('Summit_Events_Appointment_Type__c', {
        Title__c: 'Setup Cost Center Inheritance Test',
        Summit_Events__c: eventId,
        Appointment_Type_Status__c: 'Active',
      }, accessToken);

      const [before] = await runSOQL(
        `SELECT zBU_Cost_Center_Code_Override__c, zBU_Cost_Center_Code_Effective__c
         FROM Summit_Events_Appointment_Type__c WHERE Id = '${validId}'`,
        accessToken
      );
      expect(before.zBU_Cost_Center_Code_Effective__c, 'With no override, a Session should inherit the Event\'s Cost Center Code')
        .toBe(event.zBU_Cost_Center_Code__c);

      await updateRecord('Summit_Events_Appointment_Type__c', validId, { zBU_Cost_Center_Code_Override__c: 'SESSIONOVERRIDE' }, accessToken);
      const [after] = await runSOQL(
        `SELECT zBU_Cost_Center_Code_Effective__c FROM Summit_Events_Appointment_Type__c WHERE Id = '${validId}'`,
        accessToken
      );
      expect(after.zBU_Cost_Center_Code_Effective__c, 'With an override set, a Session\'s Effective should use the override value').toBe('SESSIONOVERRIDE');
    });

    await test.step('Region/Area dependent picklist and Responsible Department: live edit, real save, and persisted values', async () => {
      // Reset to a known blank state first — this step both sets and reads
      // back these same fields, so a prior run (or manual exploration)
      // having already saved them would otherwise make the "disabled while
      // blank" assertion below false on every run after the first.
      await updateRecord('Summit_Events__c', eventId, { Region__c: null, Area__c: null, zBU_Responsible_Department__c: null }, accessToken);

      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
      const summitSF = new summitEventSF(page, {});

      await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events__c/${eventId}/view`);
      await page.waitForLoadState('domcontentloaded');
      await summitSF.editButton.waitFor({ state: 'visible', timeout: 20000 });
      await summitSF.editButton.click();
      await page.waitForTimeout(2000);

      // Area is genuinely gated on Region having a value, not just visually
      // de-emphasized — confirmed via both the disabled state and its
      // placeholder data-value.
      await expect(summitSF.areaCombobox).toBeDisabled();
      expect(await summitSF.areaCombobox.getAttribute('data-value')).toBe('--None--');

      await summitSF.selectComboboxOption(summitSF.regionCombobox, 'New England');
      await expect(summitSF.areaCombobox).toBeEnabled();

      // Confirm the option set actually narrowed (New England has exactly
      // 2 valid Areas) rather than merely becoming clickable with every
      // option still offered.
      await summitSF.areaCombobox.click();
      await page.waitForTimeout(500);
      const panelId = await summitSF.areaCombobox.getAttribute('aria-controls');
      const areaValues = (await page.locator(`#${panelId}`).getByRole('option').all())
        .map(async (item) => item.getAttribute('data-value'));
      const resolvedAreaValues = (await Promise.all(areaValues)).filter((v) => v && v !== '--None--');
      await page.keyboard.press('Escape');
      expect(resolvedAreaValues.sort()).toEqual(['Boston, MA', 'Providence, RI']);

      await summitSF.selectComboboxOption(summitSF.areaCombobox, 'Boston, MA');
      await summitSF.selectComboboxOption(summitSF.responsibleDepartmentCombobox, 'Alumni Relations');

      await summitSF.saveButton.click();
      await expect(summitSF.saveButton, 'Should return to the view page after Save').toBeHidden({ timeout: 15000 });

      const [saved] = await runSOQL(
        `SELECT Region__c, Area__c, zBU_Responsible_Department__c FROM Summit_Events__c WHERE Id = '${eventId}'`,
        accessToken
      );
      expect(saved.Region__c).toBe('New England');
      expect(saved.Area__c).toBe('Boston, MA');
      expect(saved.zBU_Responsible_Department__c).toBe('Alumni Relations');
    });
  });

  // ── JIRA STORY: UEP-219 (not found) — Event Instance Detail Fields ──
  // Validation points covered in this scenario:
  //   1. Time zone and start/end date/time all save and are populated.
  //   2. A sharable registration link auto-generates and references this
  //      exact Instance's Id.
  //   3. Venue detail overrides (Location/Building) save and persist
  //      correctly.
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-003] "Host/speaker" and "School/Unit" — named in this case's own
  // description — have no matching field anywhere on Summit_Events_Instance__c
  // OR Summit_Events__c (confirmed live via full describe 2026-11-11); this
  // case's own Jira reference (UEP-219) is already noted as not found, so
  // those two sub-claims are left unasserted rather than forced onto an
  // unrelated field. "Add to Calendar" is the same already-tracked gap as
  // POSTREG-001 (no confirmed locator exists for it anywhere in this suite).
  test('[SETUP-003] A new Event Instance record populates its core detail fields and saves/displays correctly', async () => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();

    const [event] = await runSOQL(
      `SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );
    const [instance] = await runSOQL(
      `SELECT Id, Instance_Time_Zone__c, Instance_Start_Date__c, Instance_End_Date__c,
              Instance_Start_Time__c, Instance_End_Time__c, Registration_Link__c
       FROM Summit_Events_Instance__c WHERE Event__c = '${event.Id}' LIMIT 1`,
      accessToken
    );
    expect(instance, 'No Instance found for the fixture event').toBeTruthy();

    await test.step('Time zone and dates save and are populated correctly', async () => {
      expect(instance.Instance_Time_Zone__c).toBeTruthy();
      expect(instance.Instance_Start_Date__c).toBeTruthy();
      expect(instance.Instance_End_Date__c).toBeTruthy();
      expect(instance.Instance_Start_Time__c).toBeTruthy();
      expect(instance.Instance_End_Time__c).toBeTruthy();
    });

    await test.step('A sharable registration link auto-generates, referencing this exact Instance', async () => {
      expect(instance.Registration_Link__c).toContain('events/register?instanceID=');
      // Salesforce's rendered links use the 15-char case-sensitive Id — the
      // first 15 chars of the 18-char Id are always the same value, the
      // 18th-char suffix is just an appended checksum.
      expect(instance.Registration_Link__c).toContain(instance.Id.slice(0, 15));
    });

    await test.step('Venue details (Location/Building overrides) save and persist correctly', async () => {
      await updateRecord('Summit_Events_Instance__c', instance.Id, {
        Location_Title_Override__c: 'Venue Override Test Hall',
        Location_Address_Override__c: '123 Override St',
        Building_Override__c: "O'Shaghnessy-Frey Library Center",
      }, accessToken);

      const [afterSave] = await runSOQL(
        `SELECT Location_Title_Override__c, Location_Address_Override__c, Building_Override__c
         FROM Summit_Events_Instance__c WHERE Id = '${instance.Id}'`,
        accessToken
      );
      expect(afterSave.Location_Title_Override__c).toBe('Venue Override Test Hall');
      expect(afterSave.Location_Address_Override__c).toBe('123 Override St');
      expect(afterSave.Building_Override__c).toBe("O'Shaghnessy-Frey Library Center");

      await updateRecord('Summit_Events_Instance__c', instance.Id, {
        Location_Title_Override__c: null,
        Location_Address_Override__c: null,
        Building_Override__c: null,
      }, accessToken);
    });
  });

  // ── JIRA STORY: UEP-229 (Done) — Staff-Only Event Category ──
  // Validation points covered in this scenario:
  //   1. Primary Category saves and is filterable by staff via a direct
  //      SOQL query.
  //   2. The Primary Category label and value display on the staff admin
  //      record page.
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-004] zBU_Primary_Category__c (label "Primary Category") is a
  // single-select admin classification field, distinct from the public-
  // facing Filter_Category__c ("Category") that drives the discovery/filter
  // bar every FILTER-00x case exercises — nothing in this suite references
  // Primary Category anywhere on the public registration site, consistent
  // with it being staff-only. "Usable for staff filtering" is demonstrated
  // via a direct SOQL filter — the backend-testable half of that claim;
  // building/testing an actual Salesforce List View is a separate, much
  // larger scope than this case's own text calls for.
  test('[SETUP-004] A staff-only-visible Event Category saves, displays on the admin record, and is usable for staff filtering', async ({ page }) => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();
    const [event] = await runSOQL(
      `SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );
    const eventId = event.Id;

    await test.step('Saves and is filterable by staff via SOQL', async () => {
      await updateRecord('Summit_Events__c', eventId, { zBU_Primary_Category__c: 'Educational' }, accessToken);
      const matches = await runSOQL(
        `SELECT Id FROM Summit_Events__c WHERE Id = '${eventId}' AND zBU_Primary_Category__c = 'Educational'`,
        accessToken
      );
      expect(matches.length, 'Event should be filterable by its Primary Category value').toBe(1);
    });

    await test.step('Displays on the staff admin record page', async () => {
      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
      await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events__c/${eventId}/view`);
      await page.waitForLoadState('domcontentloaded');
      await expect(page.getByText('Primary Category', { exact: true }), 'Primary Category label should render on the admin record page').toBeVisible({ timeout: 15000 });
      await expect(page.locator('body')).toContainText('Educational');
    });
  });

  // ── JIRA STORY: UEP-1238 (Done) + UEP-1240 (Done) — Event Publication
  // Style / Visitor Access Level ──
  // Validation points covered in this scenario:
  //   1. A Public event appears in the public listing and is reachable via
  //      a direct registration link.
  //   2. An Invite Only event is hidden from the public listing, but a
  //      direct registration link still reaches it.
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-005] Confirmed live 2026-11-11 (never tested before — toggling
  // Publication_Style__c away from "Public" has no prior coverage anywhere
  // in this suite): "Invite Only" means not publicly discoverable, NOT
  // link-blocked — the event disappears from the public listing but a
  // direct registration link (the "invite") still reaches it. "Member Only"
  // (the third Publication_Style__c value) is out of scope here — it's
  // PENDING-001's own not-yet-built story, not part of this case's text.
  test('[SETUP-005] Publishing an Event as Public vs Invite Only produces the correct visitor access level', async ({ page }) => {
    test.setTimeout(90000);
    const accessToken = await getSFAccessToken();
    await reactivateSummitEvent(FIXTURE_EVENT_NAME);

    const [event] = await runSOQL(
      `SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );
    const eventId = event.Id;
    const [instance] = await runSOQL(
      `SELECT Id FROM Summit_Events_Instance__c WHERE Event__c = '${eventId}' LIMIT 1`,
      accessToken
    );

    await test.step('Public (no Audience): visible in the public listing and reachable via a direct link', async () => {
      await updateRecord('Summit_Events__c', eventId, { Publication_Style__c: 'Public', Audience__c: null }, accessToken);

      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await expect(page.getByText(FIXTURE_EVENT_NAME, { exact: false }).first(), 'A Public event should appear in the public listing').toBeVisible({ timeout: 20000 });

      await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance.Id}`);
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('body'), 'A direct registration link should work for a Public event').toContainText(FIXTURE_EVENT_NAME, { timeout: 15000 });
    });

    await test.step('Invite Only: hidden from the public listing, but a direct link still reaches registration', async () => {
      await updateRecord('Summit_Events__c', eventId, { Publication_Style__c: 'Invite Only' }, accessToken);

      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(3000);
      expect(await page.getByText(FIXTURE_EVENT_NAME, { exact: false }).count(), 'An Invite Only event should NOT appear in the public listing').toBe(0);

      await page.goto(`${process.env.summitEventUrl}events/register?instanceId=${instance.Id}`);
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('body'), 'A direct registration link should still reach an Invite Only event').toContainText(FIXTURE_EVENT_NAME, { timeout: 15000 });

      // Revert — later runs (and other Event Setup Automation tests) expect this fixture Public.
      await updateRecord('Summit_Events__c', eventId, { Publication_Style__c: 'Public' }, accessToken);
    });
  });

  // ── JIRA STORY: UEP-230 (Done) — Viewing Event Status ──
  // Validation points covered in this scenario:
  //   1. A newly created Summit Event with no Status specified defaults to 'Draft'.
  //   2. The Status picklist on Summit_Events__c offers only the agreed
  //      lifecycle values, with no stray 'Inactive' value.
  //   3. Every one of those active Status values can be set on an existing
  //      event and saves successfully.
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-006] UEP-230's own description only says "an enhc to a picklist -
  // add value of 'Draft'" without listing the full agreed value set by name,
  // so the exact labels aren't hardcoded here — this reads whatever is
  // actually active on Event_Status__c live and checks the COUNT (6, per the
  // tracker's own scenario line) and the absence of 'Inactive' (UEP-2549,
  // tested separately below) rather than guessing specific label text that
  // could be wrong. Uses a throwaway Summit_Events__c record (not
  // FIXTURE_EVENT_NAME) so the lifecycle-looping step can't disturb the
  // shared fixture's own Active status that other tests in this file depend on.
  test('[SETUP-006] Event Status defaults to Draft, offers only the agreed active lifecycle values, and every value can be set and saved', async () => {
    test.setTimeout(90000);
    const accessToken = await getSFAccessToken();

    const [fixtureEvent] = await runSOQL(
      `SELECT Start_Date__c, End_Date__c FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );
    expect(fixtureEvent, `"${FIXTURE_EVENT_NAME}" was not found`).toBeTruthy();

    let throwawayId = '';

    await test.step('A new event with no Status specified defaults to Draft', async () => {
      const name = `UEP-230 Status Default ${Date.now()}`;
      throwawayId = await createRecord('Summit_Events__c', {
        Name: name,
        Event_Name__c: name,
        // Event_Status__c deliberately omitted — this is the exact thing
        // being tested. Event_Fee__c also omitted so the Cost-Center-
        // required-on-Active rule (SETUP-001) can't interfere with whatever
        // status this defaults to.
        Start_Date__c: fixtureEvent.Start_Date__c,
        End_Date__c: fixtureEvent.End_Date__c,
      }, accessToken);
      expect(throwawayId, 'Record should have been created').toBeTruthy();

      const [created] = await runSOQL(`SELECT Event_Status__c FROM Summit_Events__c WHERE Id = '${throwawayId}'`, accessToken);
      expect(created.Event_Status__c, 'A new event with no Status specified should default to Draft').toBe('Draft');
    });

    let activeStatusValues: string[] = [];

    await test.step('Status picklist offers only the agreed active values, with no stray Inactive', async () => {
      const describe = await describeObject('Summit_Events__c', accessToken);
      const statusField = describe.fields.find((f: any) => f.name === 'Event_Status__c');
      expect(statusField, 'Event_Status__c not found on Summit_Events__c describe').toBeTruthy();

      activeStatusValues = (statusField.picklistValues ?? []).filter((pv: any) => pv.active).map((pv: any) => pv.value);
      expect(activeStatusValues, 'UEP-230\'s own tracker line references 6 agreed lifecycle values').toHaveLength(6);
      expect(activeStatusValues).not.toContain('Inactive');
    });

    await test.step('Every active lifecycle value can be set on an existing event and saves successfully', async () => {
      for (const statusValue of activeStatusValues) {
        await updateRecord('Summit_Events__c', throwawayId, { Event_Status__c: statusValue }, accessToken);
        const [afterUpdate] = await runSOQL(`SELECT Event_Status__c FROM Summit_Events__c WHERE Id = '${throwawayId}'`, accessToken);
        expect(afterUpdate.Event_Status__c, `Setting Event_Status__c to "${statusValue}" should save and persist`).toBe(statusValue);
      }
    });

    await deleteRecord('Summit_Events__c', throwawayId, accessToken);
  });

  // ── JIRA STORY: UEP-1990 (Done) — Hard Limit on Event Registrant Guests (cap 10) ──
  // Validation points covered in this scenario:
  //   1. Guest_Max_Amount__c = 10 (the boundary) saves successfully.
  //   2. Setting it above 10 on CREATE is blocked with a BU Guest Policy message.
  //   3. Raising an already-saved event's Guest_Max_Amount__c above 10 on EDIT
  //      is also blocked — not just a create-time check.
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-007] Uses a throwaway Summit_Events__c record, not
  // FIXTURE_EVENT_NAME — Guest_Max_Amount__c is already fixed at 10 across
  // every event this suite creates (FIXED_SUMMIT_EVENT_FIELDS in
  // summitEventSetupHelper.ts), so testing the boundary/over-boundary
  // behavior needs its own record rather than perturbing the shared
  // fixture's guest config. The exact validation-rule error text isn't
  // confirmed live — the regex below is a best-effort guess from UEP-1990's
  // own "BU Guest Policy caps the number of guests at 10" wording; tighten
  // it once a live run surfaces the real message.
  test('[SETUP-007] Guest limit of 10 saves; above 10 is blocked on both create and edit', async () => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();

    const [fixtureEvent] = await runSOQL(
      `SELECT Start_Date__c, End_Date__c FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );

    let throwawayId = '';
    const guestPolicyMessagePattern = /guest[\s\S]{0,60}10|10[\s\S]{0,60}guest/i;

    await test.step('Guest limit set to 10 (boundary) saves successfully', async () => {
      const name = `UEP-1990 Guest Limit ${Date.now()}`;
      throwawayId = await createRecord('Summit_Events__c', {
        Name: name,
        Event_Name__c: name,
        Event_Status__c: 'Draft',
        Guest_Max_Amount__c: 10,
        Start_Date__c: fixtureEvent.Start_Date__c,
        End_Date__c: fixtureEvent.End_Date__c,
      }, accessToken);
      expect(throwawayId, 'A Guest_Max_Amount__c of exactly 10 should save successfully').toBeTruthy();

      const [created] = await runSOQL(`SELECT Guest_Max_Amount__c FROM Summit_Events__c WHERE Id = '${throwawayId}'`, accessToken);
      expect(Number(created.Guest_Max_Amount__c)).toBe(10);
    });

    await test.step('Guest limit above 10 on CREATE is blocked', async () => {
      const name = `UEP-1990 Guest Limit Over ${Date.now()}`;
      await expectSalesforceRejection(
        createRecord('Summit_Events__c', {
          Name: name,
          Event_Name__c: name,
          Event_Status__c: 'Draft',
          Guest_Max_Amount__c: 11,
          Start_Date__c: fixtureEvent.Start_Date__c,
          End_Date__c: fixtureEvent.End_Date__c,
        }, accessToken),
        guestPolicyMessagePattern
      );
    });

    await test.step('Raising an existing, already-saved event above 10 on EDIT is also blocked', async () => {
      await expectSalesforceRejection(
        updateRecord('Summit_Events__c', throwawayId, { Guest_Max_Amount__c: 11 }, accessToken),
        guestPolicyMessagePattern
      );

      const [stillTen] = await runSOQL(`SELECT Guest_Max_Amount__c FROM Summit_Events__c WHERE Id = '${throwawayId}'`, accessToken);
      expect(Number(stillTen.Guest_Max_Amount__c), 'The rejected edit should not have changed the saved value').toBe(10);
    });

    await deleteRecord('Summit_Events__c', throwawayId, accessToken);
  });

  // ── JIRA STORY: UEP-201 (Done) — Participation (Invitee/Registrant/Attendee) Status ──
  // Validation points covered in this scenario:
  //   1. All agreed Status values exist on Summit_Events_Registration__c.Status__c
  //      and each one can be set and saved on an actual registration record.
  //   2. No stray/legacy values remain in the picklist beyond the agreed 10.
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-008] Status__c is the confirmed field — every registration-flow
  // spec in this suite already reads/writes it (e.g. 'Registered'/'Cancelled'
  // in summitHelpers/summitRegistrationHelper.ts). This suite has no API-
  // based way to CREATE a Summit_Events_Registration__c from scratch (it's
  // always produced by the UI registration wizard, with Contact/Event/
  // Instance wiring this file doesn't replicate), so this reuses an existing
  // live registration record instead of minting a throwaway one, looping its
  // Status__c through every active picklist value and restoring the original
  // value afterwards. Prefers a registration under a Free ($0) event if one
  // can be found, specifically to avoid any risk of a Status__c change
  // cascading into a real payment-side (e.g. refund) side effect on a paid
  // registration — falls back to the most recent registration of any kind if
  // no free-event one is found.
  test('[SETUP-008] Participation Status offers exactly the agreed 10 values, and each can be set and saved on a registration record', async () => {
    test.setTimeout(90000);
    const accessToken = await getSFAccessToken();

    let activeStatusValues: string[] = [];
    await test.step('Status__c offers only the agreed 10 values, no stray/legacy ones', async () => {
      const describe = await describeObject('Summit_Events_Registration__c', accessToken);
      const statusField = describe.fields.find((f: any) => f.name === 'Status__c');
      expect(statusField, 'Status__c not found on Summit_Events_Registration__c describe').toBeTruthy();

      activeStatusValues = (statusField.picklistValues ?? []).filter((pv: any) => pv.active).map((pv: any) => pv.value);
      expect(activeStatusValues, 'UEP-201\'s own tracker line references 10 agreed Status values').toHaveLength(10);
      // Both of this suite's own already-confirmed values must be among them.
      expect(activeStatusValues).toEqual(expect.arrayContaining(['Registered', 'Cancelled']));
    });

    await test.step('Each active value can be set and saved on an existing registration record', async () => {
      let [registration] = await runSOQL(
        `SELECT Id, Status__c FROM Summit_Events_Registration__c WHERE Event_Name__c LIKE '%Free%' ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      if (!registration) {
        [registration] = await runSOQL(
          `SELECT Id, Status__c FROM Summit_Events_Registration__c ORDER BY CreatedDate DESC LIMIT 1`,
          accessToken
        );
      }
      expect(registration, 'No Summit_Events_Registration__c record exists anywhere in this org to exercise the Status__c picklist against').toBeTruthy();
      const originalStatus = registration.Status__c;

      for (const statusValue of activeStatusValues) {
        await updateRecord('Summit_Events_Registration__c', registration.Id, { Status__c: statusValue }, accessToken);
        const [afterUpdate] = await runSOQL(`SELECT Status__c FROM Summit_Events_Registration__c WHERE Id = '${registration.Id}'`, accessToken);
        expect(afterUpdate.Status__c, `Setting Status__c to "${statusValue}" should save and persist`).toBe(statusValue);
      }

      // Restore — this is a real, pre-existing live registration record, not
      // a throwaway one created for this test.
      await updateRecord('Summit_Events_Registration__c', registration.Id, { Status__c: originalStatus }, accessToken);
    });
  });

  // ── JIRA STORY: UEP-2549 (Done) — Remove 'Inactive' Event Status value ──
  // Validation points covered in this scenario:
  //   1. 'Inactive' is no longer selectable in Event_Status__c's active picklist.
  //   2. No existing Summit_Events__c records remain with Event_Status__c = 'Inactive'.
  //   3. A normal status round-trip on the shared fixture event still saves
  //      cleanly post-removal — no automation/validation-rule error results
  //      from the removal.
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-009] Related to UEP-230 (SETUP-006) per this story's own text —
  // both target the same Event_Status__c field, but are kept as separate
  // tests since they're separate Jira stories with separate scope (UEP-230 is
  // the original 6-value lifecycle; UEP-2549 is the later bug-fix removing a
  // stray 7th value that had crept in).
  test('[SETUP-009] \'Inactive\' is no longer a selectable Event Status value, no records remain set to it, and normal status changes still save cleanly', async () => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();

    await test.step('\'Inactive\' is not in the active picklist', async () => {
      const describe = await describeObject('Summit_Events__c', accessToken);
      const statusField = describe.fields.find((f: any) => f.name === 'Event_Status__c');
      const activeValues = (statusField.picklistValues ?? []).filter((pv: any) => pv.active).map((pv: any) => pv.value);
      expect(activeValues).not.toContain('Inactive');
    });

    await test.step('No existing records remain with Status = Inactive', async () => {
      const stragglers = await runSOQL(`SELECT Id FROM Summit_Events__c WHERE Event_Status__c = 'Inactive'`, accessToken);
      expect(stragglers.length, 'No Summit_Events__c record should still be set to the removed \'Inactive\' value').toBe(0);
    });

    await test.step('No automation/validation-rule errors result from the removal — a normal status round-trip still saves cleanly', async () => {
      await markSummitEventDraft(FIXTURE_EVENT_NAME);
      await reactivateSummitEvent(FIXTURE_EVENT_NAME);

      const [event] = await runSOQL(
        `SELECT Event_Status__c FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
        accessToken
      );
      expect(event.Event_Status__c, 'Draft -> Active round-trip should complete with no errors post-removal').toBe('Active');
    });
  });

  // ── JIRA STORY: UEP-2820 (PPV) — Event Ticketing: Allow Ticket Price Edits After a Ticket Type Is Saved ──
  // Validation points covered in this scenario:
  //   1. Editing a saved event's price (event-level Event_Fee__c, and
  //      instance-level Event_Fee_Override__c) saves with no error.
  //   2. Moving a $0.00 event to a priced one with no Cost Center Code set is
  //      still blocked (the SETUP-001 Cost-Center-required-on-Active rule
  //      isn't bypassed just because this is now an EDIT instead of a create).
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-010] No dedicated "Ticket Type" object or field is referenced
  // anywhere else in this codebase (checked 2026-12-08) — UEP-2820's own text
  // reverses "Price is set at creation and cannot be edited once the Ticket
  // Type is saved" (UEP-2096) and "lock the price once registrations exist"
  // (UEP-2502 line 4), both of which, in this org's actual schema, map onto
  // the event's own Event_Fee__c (event-level) and the instance's
  // Event_Fee_Override__c (instance-level) — there's no separate "Ticket
  // Type" custom object anywhere this suite has ever touched. Built against
  // those two confirmed fields; correct this mapping if a live describe ever
  // turns up an actual distinct Ticket Type object instead. Uses
  // FIXTURE_EVENT_NAME (exclusive to this spec file) and reverts both fields
  // to their original values afterward.
  test('[SETUP-010] A saved event/instance price can be edited with no error, but moving $0 to a priced ticket with no Cost Center Code is still blocked', async () => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();

    const [event] = await runSOQL(
      `SELECT Id, Event_Fee__c FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );
    const originalFee = event.Event_Fee__c;
    const [instance] = await runSOQL(
      `SELECT Id, Event_Fee_Override__c FROM Summit_Events_Instance__c WHERE Event__c = '${event.Id}' LIMIT 1`,
      accessToken
    );
    const originalOverride = instance.Event_Fee_Override__c;

    await test.step('Editing a saved price at both event and instance level saves with no error', async () => {
      await updateRecord('Summit_Events__c', event.Id, { Event_Fee__c: 150 }, accessToken);
      await updateRecord('Summit_Events_Instance__c', instance.Id, { Event_Fee_Override__c: 75 }, accessToken);

      const [afterEdit] = await runSOQL(`SELECT Event_Fee__c FROM Summit_Events__c WHERE Id = '${event.Id}'`, accessToken);
      expect(Number(afterEdit.Event_Fee__c)).toBe(150);
      const [afterInstanceEdit] = await runSOQL(`SELECT Event_Fee_Override__c FROM Summit_Events_Instance__c WHERE Id = '${instance.Id}'`, accessToken);
      expect(Number(afterInstanceEdit.Event_Fee_Override__c)).toBe(75);

      // Revert — FIXTURE_EVENT_NAME is otherwise documented (SETUP-001) as
      // Event_Fee__c = 100.
      await updateRecord('Summit_Events__c', event.Id, { Event_Fee__c: originalFee }, accessToken);
      await updateRecord('Summit_Events_Instance__c', instance.Id, { Event_Fee_Override__c: originalOverride ?? null }, accessToken);
    });

    await test.step('Moving a $0 event to a priced one with no Cost Center Code set is still blocked', async () => {
      const name = `UEP-2820 No Cost Center ${Date.now()}`;
      const throwawayId = await createRecord('Summit_Events__c', {
        Name: name,
        Event_Name__c: name,
        Event_Status__c: 'Active',
        Event_Fee__c: 0,
        Start_Date__c: event.Start_Date__c,
        End_Date__c: event.End_Date__c,
      }, accessToken);
      expect(throwawayId, 'A $0 Active event with no Cost Center Code should save fine').toBeTruthy();

      await expectSalesforceRejection(
        updateRecord('Summit_Events__c', throwawayId, { Event_Fee__c: 50 }, accessToken),
        /Cost Center Code is required/
      );

      await deleteRecord('Summit_Events__c', throwawayId, accessToken);
    });
  });

  // [SETUP-010 cont.] UEP-2820's remaining two scenarios (a NEW registration
  // after the price change is charged the new price; an EXISTING
  // registration from before the change keeps its OLD price) need a full
  // live paid-registration flow with real payment capture to verify what
  // amount actually gets charged/stored per registration — a materially
  // different precondition from the pure API field-edit checks above, and
  // out of this schema/API-only file's scope (REG-/PAY- own that kind of
  // flow elsewhere in this suite).
  test('[SETUP-010 cont.] A new registration after a ticket price change is charged the new price; an existing registration keeps its old price', async () => {
    test.skip(true, 'Needs a full live paid-registration flow (register once before the price change, again after, then compare each registration\'s actually-charged amount) — out of scope for this schema/API-only spec file. REG-/PAY- own full registration-and-payment flows elsewhere in this suite.');
  });

  // ── JIRA STORY: UEP-2821 (PPV) — Allow an Event Instance to be moved to a different Event ──
  // Validation points covered in this scenario:
  //   1. Changing an Instance's Event__c lookup to a different Summit_Events__c
  //      record succeeds (reverses the master-detail "no reparenting" block
  //      this story's own text describes as the root cause).
  //   2. Summit_Events_Registration__c carries its own independent Event__c
  //      lookup (a real reference field, not derived through the Instance) —
  //      the schema-level reason moving an Instance doesn't cascade to update
  //      any registration or ticket type already pointed at the old event.
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-011] UEP-2821 is PPV (not yet confirmed Done/live) — this asserts
  // the FIXED behavior the story's own AC describes (reparenting succeeds).
  // If this sandbox hasn't received the fix yet, step 1 below will instead
  // throw Salesforce's standard master-detail reparenting error ("...field is
  // a master-detail field and reparenting is turned off...") — that's the
  // CURRENT, pre-fix behavior this story's own text documents, not a mistake
  // in this test. Confirm live and wrap step 1 in test.fail() if this
  // sandbox still has the old behavior. Uses two throwaway events + a
  // throwaway instance (not FIXTURE_EVENT_NAME) since reparenting the shared
  // fixture's own instance would break every other test in this file relying
  // on it.
  test('[SETUP-011] An Instance\'s Event lookup can be moved to a different Event; a Registration\'s own Event lookup is independent of the Instance', async () => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();

    const [fixtureWindow] = await runSOQL(
      `SELECT Start_Date__c, End_Date__c FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );

    const sourceName = `UEP-2821 Source ${Date.now()}`;
    const sourceEventId = await createRecord('Summit_Events__c', {
      Name: sourceName,
      Event_Name__c: sourceName,
      Event_Status__c: 'Draft',
      Event_Fee__c: 0,
      Start_Date__c: fixtureWindow.Start_Date__c,
      End_Date__c: fixtureWindow.End_Date__c,
    }, accessToken);

    const destName = `UEP-2821 Destination ${Date.now()}`;
    const destEventId = await createRecord('Summit_Events__c', {
      Name: destName,
      Event_Name__c: destName,
      Event_Status__c: 'Draft',
      Event_Fee__c: 0,
      Start_Date__c: fixtureWindow.Start_Date__c,
      End_Date__c: fixtureWindow.End_Date__c,
    }, accessToken);

    const instanceId = await createSummitEventInstance(sourceEventId, { Name: 'UEP-2821 Instance' });

    await test.step('Cloning-equivalent: changing the Instance\'s Event lookup to a different Event succeeds', async () => {
      await updateRecord('Summit_Events_Instance__c', instanceId, { Event__c: destEventId }, accessToken);
      const [movedInstance] = await runSOQL(`SELECT Event__c FROM Summit_Events_Instance__c WHERE Id = '${instanceId}'`, accessToken);
      expect(movedInstance.Event__c, 'The Instance should now show under the destination Event').toBe(destEventId);
    });

    await test.step('A Registration\'s own Event lookup is a real, independent reference field (not derived through the Instance)', async () => {
      const describe = await describeObject('Summit_Events_Registration__c', accessToken);
      const eventLookupField = describe.fields.find((f: any) => f.name === 'Event__c');
      expect(eventLookupField, 'Event__c not found on Summit_Events_Registration__c describe').toBeTruthy();
      expect(eventLookupField.type, 'Should be a true lookup/reference field, confirming it holds its own independent value rather than being derived from the Instance it was registered against').toBe('reference');
    });

    await deleteRecord('Summit_Events_Instance__c', instanceId, accessToken);
    await deleteRecord('Summit_Events__c', sourceEventId, accessToken);
    await deleteRecord('Summit_Events__c', destEventId, accessToken);
  });

  // [SETUP-011 cont.] UEP-2821's own description (above) only documents the
  // master-detail reparenting restriction itself — it does NOT mention any
  // rule gating the move by the destination event's own status (Planning/
  // Draft/Active only). That status-gate appears to be this scenario-set's
  // own paraphrase, not something stated in the actual Jira text, so it
  // isn't safely assertable without a live describe of whatever validation
  // rule (if any) actually governs this, or BA/dev confirmation of the
  // intended rule.
  test('[SETUP-011 cont.] A Planning/Draft instance cannot be moved to an Event that isn\'t Planning/Draft/Active', async () => {
    test.skip(true, 'This specific destination-status restriction isn\'t described anywhere in UEP-2821\'s own Jira text (only the master-detail reparenting block itself is) — needs BA/dev confirmation of the actual intended rule, or a live describe of whatever validation rule enforces it, before writing a real assertion instead of guessing.');
  });

  // ── JIRA STORY: UEP-2840 (PPV) — Add additional Picklist values to Region Field ──
  // Validation points covered in this scenario:
  //   1. Region__c's active values total exactly 12, sorted alphabetically,
  //      with 'Other' always last.
  //   2. 'Mid-West' is renamed to 'Midwest' (present once, active; the old
  //      'Mid-West' label is gone entirely, not left behind inactive).
  //   3. A new value with no Area dependency (Boston) saves fine with
  //      Area__c left blank.
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-012] UEP-2840 is PPV. Checks the active-value SET and that it's
  // self-sorted (compares the live array against its own .sort() rather than
  // hardcoding one fixed literal ordering) instead of assuming a specific
  // hyphen/space tie-break, since the story only specifies "sort Alphabetical"
  // not a precise collation rule. Reuses FIXTURE_EVENT_NAME for the Boston/
  // blank-Area check (temporary — reverted back to 'New England'/'Boston, MA',
  // SETUP-001's own established state, at the end).
  test('[SETUP-012] Region offers exactly the 12 new values, alphabetically sorted with Other last, Mid-West renamed (not duplicated) to Midwest, and a new no-Area-dependency value saves fine', async () => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();

    let activeRegionValues: string[] = [];
    await test.step('Region active values: exactly 12, alphabetical, Other last', async () => {
      const describe = await describeObject('Summit_Events__c', accessToken);
      const regionField = describe.fields.find((f: any) => f.name === 'Region__c');
      expect(regionField, 'Region__c not found on Summit_Events__c describe').toBeTruthy();

      activeRegionValues = (regionField.picklistValues ?? []).filter((pv: any) => pv.active).map((pv: any) => pv.value);
      expect(activeRegionValues).toHaveLength(12);
      expect(activeRegionValues[activeRegionValues.length - 1]).toBe('Other');

      const withoutOther = activeRegionValues.slice(0, -1);
      expect(withoutOther, 'Every value before Other should already be in alphabetical order').toEqual([...withoutOther].sort());

      expect(activeRegionValues).toEqual(expect.arrayContaining([
        'New York Tri-state', 'Boston', 'Florida', 'Southern California', 'Northern California',
      ]));
    });

    await test.step('Mid-West is renamed to Midwest, not duplicated', async () => {
      const describe = await describeObject('Summit_Events__c', accessToken);
      const regionField = describe.fields.find((f: any) => f.name === 'Region__c');
      const allValues = (regionField.picklistValues ?? []).map((pv: any) => pv.value);

      expect(activeRegionValues).toContain('Midwest');
      // Checked against the FULL list (active + inactive), not just active —
      // a true rename leaves no 'Mid-West' entry behind at all, inactive or not.
      expect(allValues).not.toContain('Mid-West');
    });

    await test.step('A new value with no Area dependency (Boston) saves fine with Area left blank', async () => {
      const [event] = await runSOQL(`SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`, accessToken);
      await updateRecord('Summit_Events__c', event.Id, { Region__c: 'Boston', Area__c: null }, accessToken);

      const [saved] = await runSOQL(`SELECT Region__c, Area__c FROM Summit_Events__c WHERE Id = '${event.Id}'`, accessToken);
      expect(saved.Region__c).toBe('Boston');
      expect(saved.Area__c).toBeFalsy();

      // Revert — SETUP-001 establishes and depends on Region__c = 'New
      // England' / Area__c = 'Boston, MA' as this fixture's steady state.
      await updateRecord('Summit_Events__c', event.Id, { Region__c: 'New England', Area__c: 'Boston, MA' }, accessToken);
    });
  });

  // ── JIRA STORY: UEP-2426 (Done) — Summit Event Field and Filter Adjustments from UAT (this agent's assigned scenarios only — see the sibling FILTER-001-to-011 file for the rest) ──
  // Validation points covered in this scenario:
  //   1. School/College/Unit (College__c) is no longer required — an event
  //      saves fine with it left blank.
  //   2. 'All-Alumni' no longer appears in the Category (Filter_Category__c)
  //      active picklist.
  //   3. The field backing "Location Type" is now labeled "Event Format"
  //      (Summit_Events__c.Location_Type__c), with In Person/Hybrid/Online as
  //      its active values.
  //   4. The Area field's inline help text includes "Does not display to
  //      Registrants".
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-013] This is the schema/admin-field half of UEP-2426 — the
  // discovery-filter-bar half of this same story is built in the sibling
  // FILTER-001-to-011 file by a different agent; nothing here duplicates
  // that. All 4 checks are pure Summit_Events__c describe/field reads,
  // consistent with this file's API-only style. 'All-Alumni' being gone from
  // the active Filter_Category__c picklist is independently corroborated by
  // summitEventSetupHelper.ts's own PICKLIST_FUZZY_KEYWORDS comment
  // (confirmed live 2026-09-30 on ueptest). Label/help-text checks read
  // describe's own field.label/field.inlineHelpText metadata rather than a
  // rendered page, so a page-layout-only override (not reflected in the
  // field's own metadata) wouldn't be caught here — flag that gap if a live
  // check ever shows the rendered UI disagreeing with these describe-level
  // values.
  test('[SETUP-013] School/College/Unit is optional, \'All-Alumni\' is gone from Category, Location Type now reads \'Event Format\' with In Person/Hybrid/Online, and Area\'s help text is updated', async () => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();

    await test.step('Event saves with School/College/Unit (College__c) left blank', async () => {
      const [event] = await runSOQL(`SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`, accessToken);
      await updateRecord('Summit_Events__c', event.Id, { College__c: null }, accessToken);
      const [saved] = await runSOQL(`SELECT College__c FROM Summit_Events__c WHERE Id = '${event.Id}'`, accessToken);
      expect(saved.College__c, 'College__c should now save as blank with no error').toBeFalsy();
    });

    const describe = await describeObject('Summit_Events__c', accessToken);

    await test.step('Category (Filter_Category__c) no longer offers \'All-Alumni\'', async () => {
      const categoryField = describe.fields.find((f: any) => f.name === 'Filter_Category__c');
      const activeValues = (categoryField.picklistValues ?? []).filter((pv: any) => pv.active).map((pv: any) => pv.value);
      expect(activeValues).not.toContain('All-Alumni');
    });

    await test.step('Location_Type__c now reads "Event Format" with In Person/Hybrid/Online active', async () => {
      const formatField = describe.fields.find((f: any) => f.name === 'Location_Type__c');
      expect(formatField.label, 'Field label should now read "Event Format", not "Location Type"').toBe('Event Format');
      const activeValues = (formatField.picklistValues ?? []).filter((pv: any) => pv.active).map((pv: any) => pv.value);
      expect(activeValues).toEqual(['In Person', 'Hybrid', 'Online']);
    });

    await test.step('Area field\'s help text includes "Does not display to Registrants"', async () => {
      const areaField = describe.fields.find((f: any) => f.name === 'Area__c');
      expect(areaField.inlineHelpText ?? '').toContain('Does not display to Registrants');
    });
  });

  // ── JIRA STORY: UEP-2576 (Done) — Event Record Category (multi-select, required) (this agent's assigned scenarios only) ──
  // Validation points covered in this scenario:
  //   1. Saving an event with no Category (Filter_Category__c) selected is
  //      blocked — it's required.
  //   2. Selecting multiple categories and saving persists all of them
  //      (Filter_Category__c is a multi-select picklist).
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-014] Flagging a real discrepancy rather than silently working
  // around it: SETUP-001's own already-confirmed-live negative test
  // (2026-11-11) creates a Draft Summit_Events__c record with NO
  // Filter_Category__c at all, and it saves successfully — directly
  // contradicting a blanket "Category is always required" reading of this
  // story. The likely reconciliation (same shape as SETUP-001's own
  // Cost-Center-required-on-Active-only finding) is that the requirement is
  // scoped to Event_Status__c = 'Active', not every status — so the
  // negative check below uses an Active throwaway record (Event_Fee__c = 0,
  // so the unrelated Cost-Center rule can't also fire) to actually exercise
  // it. If this still saves successfully live, that confirms the
  // requirement isn't Active-scoped either and needs a fresh look rather
  // than this test being wrong.
  test('[SETUP-014] Saving an Active event with no Category is blocked; selecting multiple Categories persists all of them', async () => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();

    const [fixtureWindow] = await runSOQL(
      `SELECT Start_Date__c, End_Date__c FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );

    await test.step('Saving an event with no Category selected is blocked', async () => {
      const name = `UEP-2576 No Category ${Date.now()}`;
      await expectSalesforceRejection(
        createRecord('Summit_Events__c', {
          Name: name,
          Event_Name__c: name,
          Event_Status__c: 'Active',
          Event_Fee__c: 0,
          Start_Date__c: fixtureWindow.Start_Date__c,
          End_Date__c: fixtureWindow.End_Date__c,
          // Filter_Category__c deliberately omitted.
        }, accessToken),
        /Categor(y|ies)/i
      );
    });

    await test.step('Selecting multiple Categories and saving persists all of them', async () => {
      const describe = await describeObject('Summit_Events__c', accessToken);
      const categoryField = describe.fields.find((f: any) => f.name === 'Filter_Category__c');
      const activeValues: string[] = (categoryField.picklistValues ?? []).filter((pv: any) => pv.active).map((pv: any) => pv.value);
      expect(activeValues.length, 'Need at least 2 active Category values to test multi-select').toBeGreaterThanOrEqual(2);
      const chosen = activeValues.slice(0, 2);

      const name = `UEP-2576 Multi Category ${Date.now()}`;
      const throwawayId = await createRecord('Summit_Events__c', {
        Name: name,
        Event_Name__c: name,
        Event_Status__c: 'Active',
        Event_Fee__c: 0,
        Filter_Category__c: chosen.join(';'),
        Start_Date__c: fixtureWindow.Start_Date__c,
        End_Date__c: fixtureWindow.End_Date__c,
      }, accessToken);
      expect(throwawayId, 'An event with multiple Categories selected should save successfully').toBeTruthy();

      const [saved] = await runSOQL(`SELECT Filter_Category__c FROM Summit_Events__c WHERE Id = '${throwawayId}'`, accessToken);
      const savedValues = String(saved.Filter_Category__c ?? '').split(';').filter(Boolean);
      expect(savedValues.sort()).toEqual([...chosen].sort());

      await deleteRecord('Summit_Events__c', throwawayId, accessToken);
    });
  });

  // ── JIRA STORY: UEP-2730 (Done) — Instance Location Type Override Picklist Doesn't Match the Event Format Values (this agent's assigned scenarios only) ──
  // Validation points covered in this scenario:
  //   1. Location_Type_Override__c offers In Person/Hybrid/Online active,
  //      same order as the event's own Location_Type__c; On-Site/Off-Campus
  //      present but inactive (deactivated, not deleted).
  //   2. Setting the override to Hybrid/Online shows the correctly mapped
  //      card label (Hybrid/Virtual) on the public listing card.
  //   3. An existing pre-migration instance (old On-Site/Off-Campus
  //      override) now displays as "In Person" on its public listing card.
  //   4. Attempting to set the override to an inactive value (e.g.
  //      'On-Site') is rejected — restricted picklist.
  // ──────────────────────────────────────────────────────────────
  //
  // [SETUP-015] Field/value names and the exact rejection wording ("bad
  // value for restricted picklist") are taken verbatim from UEP-2730's own
  // description, not guessed. Temporarily overrides FIXTURE_EVENT_NAME's own
  // Instance for the card-label checks (reverted to no override afterward —
  // SETUP-001 already establishes this fixture's own Location_Type__c as
  // 'Online' with no instance-level override, so reverting restores exactly
  // that). The "pre-migration data" check is read-only and depends on at
  // least one such legacy record already existing somewhere in this org —
  // if none exist (e.g. a freshly refreshed sandbox with no migrated
  // history), that step's own assertion will fail with a clear message
  // rather than silently passing; it isn't something this suite can
  // fabricate without reproducing the exact pre-fix, now-blocked
  // restricted-picklist state. Deliberately does NOT reactivate a found
  // legacy event if it's currently Draft/unpublished — doing so would be an
  // unsolicited change to an unrelated, already-retired record in a shared
  // sandbox; if the found event isn't published, the card-label assertion
  // will fail for that unrelated reason, not a wrongly-mapped label.
  test('[SETUP-015] Instance Location Type Override matches the Event Format value set, maps to the correct card label, and rejects inactive legacy values', async ({ page }) => {
    test.setTimeout(120000);
    const accessToken = await getSFAccessToken();

    await test.step('Override offers In Person/Hybrid/Online active (same order as the event), On-Site/Off-Campus inactive', async () => {
      const describe = await describeObject('Summit_Events_Instance__c', accessToken);
      const overrideField = describe.fields.find((f: any) => f.name === 'Location_Type_Override__c');
      expect(overrideField, 'Location_Type_Override__c not found on Summit_Events_Instance__c describe').toBeTruthy();

      const activeValues = (overrideField.picklistValues ?? []).filter((pv: any) => pv.active).map((pv: any) => pv.value);
      expect(activeValues).toEqual(['In Person', 'Hybrid', 'Online']);

      const onSite = overrideField.picklistValues.find((pv: any) => pv.value === 'On-Site');
      const offCampus = overrideField.picklistValues.find((pv: any) => pv.value === 'Off-Campus');
      expect(onSite, 'On-Site should still exist on the picklist, just inactive').toBeTruthy();
      expect(offCampus, 'Off-Campus should still exist on the picklist, just inactive').toBeTruthy();
      expect(onSite.active).toBe(false);
      expect(offCampus.active).toBe(false);
    });

    const [event] = await runSOQL(`SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`, accessToken);
    const [instance] = await runSOQL(`SELECT Id, Location_Type_Override__c FROM Summit_Events_Instance__c WHERE Event__c = '${event.Id}' LIMIT 1`, accessToken);
    const originalOverride = instance.Location_Type_Override__c;
    // Same card-container XPath summitRegistrationPage.ts's own eventCard
    // uses — inlined here since this API-only spec file doesn't import that
    // page class. Confirms the mapped word appears somewhere in the card's
    // own text, not a specific unconfirmed badge/class locator.
    const card = page.locator(`//h3[normalize-space()='${FIXTURE_EVENT_NAME}']/ancestor::div[@class='summit-events-event-card']`);

    await test.step('Setting the override to Hybrid/Online shows the correctly mapped card label (Hybrid/Virtual)', async () => {
      await reactivateSummitEvent(FIXTURE_EVENT_NAME);

      await updateRecord('Summit_Events_Instance__c', instance.Id, { Location_Type_Override__c: 'Hybrid' }, accessToken);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await expect(card, 'Card should be visible with Hybrid override set').toBeVisible({ timeout: 20000 });
      await expect(card, 'Hybrid override should show the "Hybrid" card label').toContainText('Hybrid');

      await updateRecord('Summit_Events_Instance__c', instance.Id, { Location_Type_Override__c: 'Online' }, accessToken);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await expect(card, 'Online override should show the "Virtual" card label, not "Online"').toContainText('Virtual');
    });

    await test.step('An existing pre-migration instance (old On-Site/Off-Campus override) now displays as "In Person"', async () => {
      const legacyInstances = await runSOQL(
        `SELECT Id, Event__c FROM Summit_Events_Instance__c WHERE Location_Type_Override__c IN ('On-Site', 'Off-Campus') LIMIT 1`,
        accessToken
      );
      expect(
        legacyInstances.length,
        'Expected at least one pre-migration Instance with a legacy On-Site/Off-Campus override to exist in this org to verify the migration-display rule — if none exist in this sandbox, this needs a manually-seeded legacy record (On-Site/Off-Campus is now an inactive restricted-picklist value, so it can no longer be set via a fresh create/update to simulate one)'
      ).toBeGreaterThan(0);

      const [legacyEvent] = await runSOQL(`SELECT Event_Name__c FROM Summit_Events__c WHERE Id = '${legacyInstances[0].Event__c}' LIMIT 1`, accessToken);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      const legacyCard = page.locator(`//h3[normalize-space()='${legacyEvent.Event_Name__c}']/ancestor::div[@class='summit-events-event-card']`);
      await expect(legacyCard, 'A migrated On-Site/Off-Campus override should now display as "In Person" on its card').toContainText('In Person', { timeout: 20000 });
    });

    await test.step('Attempting to set the override to an inactive value (On-Site) is rejected — restricted picklist', async () => {
      await expectSalesforceRejection(
        updateRecord('Summit_Events_Instance__c', instance.Id, { Location_Type_Override__c: 'On-Site' }, accessToken),
        /bad value for restricted picklist/i
      );
    });

    // Revert — SETUP-001 establishes this fixture's Instance with no override set.
    await updateRecord('Summit_Events_Instance__c', instance.Id, { Location_Type_Override__c: originalOverride ?? null }, accessToken);
  });
});
