import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { createRecord, updateRecord, deleteRecord, runSOQL } from '../../../utils/apiHelper';
import { ensureSummitEventReady, markSummitEventDraft, reactivateSummitEvent } from '../../../utils/summitHelpers/summitEventSetupHelper';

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
});
