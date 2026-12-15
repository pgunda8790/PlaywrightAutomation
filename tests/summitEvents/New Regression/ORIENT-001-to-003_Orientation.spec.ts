import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { tag, label } from 'allure-js-commons';
import { loginSF } from '../../../utils/auth';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { createRecord, updateRecord, deleteRecord, runSOQL, describeObject } from '../../../utils/apiHelper';
import { ensureSummitEventReady, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

// Same helper as SETUP-001-003-004-005_EventSetup.spec.ts (not exported from
// there, so copied rather than imported — see this task's own note that
// touching that file is out of scope). apiHelper's createRecord/updateRecord
// rethrow the raw axios error, whose own .message is a generic "Request
// failed with status code 400" — the real Salesforce error text (validation
// rule OR a plain type-coercion/length error, both come back in the same
// shape) lives in error.response.data[0].message. Confirms the call actually
// failed AND that it failed for the expected reason, not just "something,
// anything, went wrong".
async function expectSalesforceRejection(promise: Promise<any>, messagePattern: RegExp) {
  try {
    await promise;
    throw new Error('Expected the Salesforce API call to be rejected, but it succeeded.');
  } catch (e: any) {
    const sfMessage = e.response?.data?.[0]?.message;
    expect(sfMessage, `Expected a Salesforce error matching ${messagePattern}, got: ${JSON.stringify(e.response?.data ?? e.message)}`).toMatch(messagePattern);
  }
}

// "Orientation" is a brand-new line of business riding on the existing
// Summit Events object model (distinct from the Advancement-style events the
// rest of this suite exercises) — UEP-2850/2853/2869 are the first 3 stories
// adding its schema. All three are field-existence/schema/picklist-level
// checks on Summit_Events_Registration__c and Summit_Events__c, so this file
// follows SETUP-001-003-004-005's own shape: mostly API-level (describe +
// SOQL + create/update/delete), one small UI-record-page check. Reuses the
// SAME "Event Setup Automation" fixture SETUP-001 already ensures exists
// (Event_Instance__c is the only field required to create a throwaway
// Summit_Events_Registration__c — confirmed live via describe — so this
// fixture's one Instance is all that's needed to scope test registrations
// against).
const FIXTURE_EVENT_NAME = 'Event Setup Automation';

test.describe('Orientation', () => {

  // This file never activates FIXTURE_EVENT_NAME itself (ensureSummitEventReady
  // below just self-heals it back to the FIXED_SUMMIT_EVENT_FIELDS baseline,
  // which includes Event_Status__c: 'Active') — without parking it back to
  // Draft here too, a standalone run of this file leaves it Active with no
  // other spec's afterAll to catch it.
  test.afterAll(async () => {
    await markSummitEventDraft(FIXTURE_EVENT_NAME);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(FIXTURE_EVENT_NAME);
    expect(eventId, `ensureSummitEventReady returned no Id for "${FIXTURE_EVENT_NAME}"`).toBeTruthy();
  });

  // ── JIRA STORY: UEP-2850 (PPV) — Add Group Number and Group Text to Summit
  // Event Registrations ──
  // Validation points covered in this scenario:
  //   1. Both fields exist on Summit_Events_Registration__c with the correct
  //      type/length and inline help text, and are visible on a
  //      registration's admin record page.
  //   2. Entering, changing, and clearing both values round-trips correctly.
  //   3. Group Number rejects non-numeric input.
  // ──────────────────────────────────────────────────────────────
  //
  // [ORIENT-001] Everything below confirmed LIVE against ueptest 2026-12-08
  // via direct describe()/SOQL/create/update calls against a dedicated
  // throwaway registration (created against the fixture event's own
  // Instance, deleted at the end) — not assumed from the Jira text alone.
  // Per UEP-2850's own "Scope [DECIDED]" bullets: neither field carries the
  // zBU_ prefix the Orientation answer fields in UEP-2853 all use ("useful
  // to any Summit customer, not just BU... CRM field standard, 11-04"),
  // confirmed by their absence under a zBU_ name on the same object.
  // "The right layout position" (UEP-2850's own phrase) isn't independently
  // verified beyond "both fields render somewhere on the record page" — no
  // Layout/Field-Level-Security describe was available to confirm exact
  // section/column placement, same limitation SETUP-001/003 already noted
  // for similar "right spot on the page" sub-claims.
  test('[ORIENT-001] Group Number and Group Text exist with the correct schema/help text, round-trip correctly, and reject non-numeric input', async ({ page }) => {
    test.setTimeout(90000);
    const accessToken = await getSFAccessToken();

    const [event] = await runSOQL(
      `SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );
    expect(event, `"${FIXTURE_EVENT_NAME}" was not found`).toBeTruthy();
    const [instance] = await runSOQL(
      `SELECT Id FROM Summit_Events_Instance__c WHERE Event__c = '${event.Id}' LIMIT 1`,
      accessToken
    );
    expect(instance, 'No Instance found for the fixture event').toBeTruthy();

    let registrationId: string | null = null;

    await test.step('Both fields exist on Summit_Events_Registration__c with the correct type/length and help text', async () => {
      const describe = await describeObject('Summit_Events_Registration__c', accessToken);

      const groupNumber = describe.fields.find((f: any) => f.name === 'Group_Number__c');
      expect(groupNumber, 'Group_Number__c not found on Summit_Events_Registration__c').toBeTruthy();
      expect(groupNumber.label).toBe('Group Number');
      expect(groupNumber.type).toBe('double');
      expect(groupNumber.precision).toBe(5);
      expect(groupNumber.scale).toBe(0);
      expect(groupNumber.inlineHelpText).toBe('The number of the group this registrant is assigned to at the event, for example 72.');

      const groupText = describe.fields.find((f: any) => f.name === 'Group_Text__c');
      expect(groupText, 'Group_Text__c not found on Summit_Events_Registration__c').toBeTruthy();
      expect(groupText.label).toBe('Group Text');
      expect(groupText.type).toBe('string');
      expect(groupText.length).toBe(255);
      expect(groupText.inlineHelpText).toBe('The name or label of the group this registrant is assigned to at the event.');

      // No zBU_ prefix on either field — UEP-2850's own decided scope.
      expect(describe.fields.some((f: any) => f.name === 'zBU_Group_Number__c'), 'Group Number should NOT carry a zBU_ prefix per UEP-2850\'s decided scope').toBe(false);
      expect(describe.fields.some((f: any) => f.name === 'zBU_Group_Text__c'), 'Group Text should NOT carry a zBU_ prefix per UEP-2850\'s decided scope').toBe(false);
    });

    await test.step('Both fields are visible on a registration\'s admin record page', async () => {
      const [anyRegistration] = await runSOQL(
        `SELECT Id FROM Summit_Events_Registration__c WHERE Status__c = 'Registered' ORDER BY CreatedDate DESC LIMIT 1`,
        accessToken
      );
      expect(anyRegistration, 'Need at least one "Registered" Summit_Events_Registration__c to check its record page').toBeTruthy();

      await loginSF(page);
      await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events_Registration__c/${anyRegistration.Id}/view`);
      await page.waitForLoadState('domcontentloaded');

      await expect(page.getByText('Group Number', { exact: true }).first(), 'Group Number label should render on the admin record page').toBeVisible({ timeout: 20000 });
      await expect(page.getByText('Group Text', { exact: true }).first(), 'Group Text label should render on the admin record page').toBeVisible();
    });

    await test.step('Entering, changing, and clearing both values persists correctly', async () => {
      registrationId = await createRecord('Summit_Events_Registration__c', {
        Event_Instance__c: instance.Id,
        Registrant_First_Name__c: 'OrientAutomation',
        Registrant_Last_Name__c: 'GroupFieldsTest',
        Registrant_Email__c: `orient.group.${Date.now()}@bu.edu`,
        Group_Number__c: 72,
        Group_Text__c: 'Alpha Squad',
      }, accessToken);
      expect(registrationId, 'Throwaway Summit_Events_Registration__c did not create').toBeTruthy();

      const [afterCreate] = await runSOQL(
        `SELECT Group_Number__c, Group_Text__c FROM Summit_Events_Registration__c WHERE Id = '${registrationId}'`,
        accessToken
      );
      expect(Number(afterCreate.Group_Number__c)).toBe(72);
      expect(afterCreate.Group_Text__c).toBe('Alpha Squad');

      await updateRecord('Summit_Events_Registration__c', registrationId!, { Group_Number__c: 15, Group_Text__c: 'Bravo Team' }, accessToken);
      const [afterChange] = await runSOQL(
        `SELECT Group_Number__c, Group_Text__c FROM Summit_Events_Registration__c WHERE Id = '${registrationId}'`,
        accessToken
      );
      expect(Number(afterChange.Group_Number__c)).toBe(15);
      expect(afterChange.Group_Text__c).toBe('Bravo Team');

      await updateRecord('Summit_Events_Registration__c', registrationId!, { Group_Number__c: null, Group_Text__c: null }, accessToken);
      const [afterClear] = await runSOQL(
        `SELECT Group_Number__c, Group_Text__c FROM Summit_Events_Registration__c WHERE Id = '${registrationId}'`,
        accessToken
      );
      expect(afterClear.Group_Number__c).toBeNull();
      expect(afterClear.Group_Text__c).toBeNull();
    });

    await test.step('Group Number rejects non-numeric input', async () => {
      // Real Salesforce response confirmed live 2026-12-08: errorCode
      // "JSON_PARSER_ERROR", message "Cannot deserialize instance of double
      // from VALUE_STRING value ABC ...". A type-coercion rejection, not a
      // custom validation rule — but the same [{ message, errorCode }]
      // response shape expectSalesforceRejection already expects.
      await expectSalesforceRejection(
        updateRecord('Summit_Events_Registration__c', registrationId!, { Group_Number__c: 'ABC' }, accessToken),
        /Cannot deserialize instance of double from VALUE_STRING/
      );
    });

    if (registrationId) {
      await deleteRecord('Summit_Events_Registration__c', registrationId, accessToken);
    }
  });

  // ── JIRA STORY: UEP-2853 (PPV) — Add Orientation Answer Fields to Summit
  // Event Registrations ──
  // Validation points covered in this scenario:
  //   1. All 20 fields exist on Summit_Events_Registration__c with the
  //      correct type/length/values and inline help text, matching word for
  //      word.
  //   2. Long-text fields known to exceed 255 chars in prod data
  //      (Accommodation Details / Nut Allergy Details) accept long text.
  //   3. Dairy Allergy Details specifically stays capped at 255 (the one
  //      exception UEP-2853's own description calls out).
  //   4. Phone numbers save exactly as typed, no reformatting.
  // ──────────────────────────────────────────────────────────────
  //
  // [ORIENT-002] All 20 field names/types/lengths/help text below were
  // pulled from a live describe() against ueptest 2026-12-08 — none invented
  // or guessed from the Jira text alone (the object is brand new; nothing
  // elsewhere in this suite references it yet). The long-text/cap/phone
  // behaviors were likewise all confirmed live against a dedicated throwaway
  // registration (created + deleted within this same test, scoped to the
  // fixture event's Instance): a 300-char string was accepted in full on
  // both Accommodation Details and Nut Allergy Details (each a Long Text
  // Area, API length 32768 — comfortably past the 255-char field type,
  // matching "31 accommodation answers and 26 nut answers run past 255
  // characters" in UEP-2853's own description), the same 300-char string was
  // REJECTED outright (not silently truncated) on Dairy Allergy Details with
  // a real "STRING_TOO_LONG... max length=255" error, and "617-555-0101"
  // round-tripped through Emergency Contact Phone unchanged.
  test('[ORIENT-002] All 20 Orientation answer fields exist with the correct schema/help text; long-text fields accept long text, Dairy Allergy Details stays capped at 255, and phone numbers save as typed', async () => {
    test.setTimeout(60000);
    const accessToken = await getSFAccessToken();

    const [event] = await runSOQL(
      `SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
      accessToken
    );
    expect(event, `"${FIXTURE_EVENT_NAME}" was not found`).toBeTruthy();
    const [instance] = await runSOQL(
      `SELECT Id FROM Summit_Events_Instance__c WHERE Event__c = '${event.Id}' LIMIT 1`,
      accessToken
    );
    expect(instance, 'No Instance found for the fixture event').toBeTruthy();

    // Dining (Yes/No + 8 checkboxes, 4 of which have their own details box),
    // Accommodations (2), Emergency contact (2), and the 3 standalone
    // fields — exactly the 20 UEP-2853's own "Scope [DECIDED]" bullets list.
    const ORIENTATION_FIELD_SPECS: { name: string; label: string; type: string; length?: number; helpText: string }[] = [
      { name: 'zBU_Dining_Needs__c', label: 'Dining Needs', type: 'picklist', helpText: 'Yes if the registrant has dining preferences or food allergies.' },
      { name: 'zBU_Vegetarian_Meals__c', label: 'Vegetarian Meals', type: 'boolean', helpText: 'Checked if the registrant requires vegetarian meals.' },
      { name: 'zBU_Vegan_Meals__c', label: 'Vegan Meals', type: 'boolean', helpText: 'Checked if the registrant requires vegan meals.' },
      { name: 'zBU_Kosher_Meals__c', label: 'Kosher Meals', type: 'boolean', helpText: 'Checked if the registrant requires kosher meals.' },
      { name: 'zBU_Halal_Meals__c', label: 'Halal Meals', type: 'boolean', helpText: 'Checked if the registrant requires halal meals.' },
      { name: 'zBU_Gluten_Free__c', label: 'Gluten Free', type: 'boolean', helpText: 'Checked if the registrant requires gluten-free meals.' },
      { name: 'zBU_Gluten_Free_Details__c', label: 'Gluten Free Details', type: 'textarea', length: 32768, helpText: 'What the registrant told us about their gluten-free request.' },
      { name: 'zBU_Dairy_Free_Meals__c', label: 'Dairy Free Meals', type: 'boolean', helpText: 'Checked if the registrant requires dairy-free meals.' },
      { name: 'zBU_Dairy_Allergy_Details__c', label: 'Dairy Allergy Details', type: 'string', length: 255, helpText: 'What the registrant told us about their dairy allergy.' },
      { name: 'zBU_Nut_Allergy__c', label: 'Nut Allergy', type: 'boolean', helpText: 'Checked if the registrant has a nut or peanut allergy.' },
      { name: 'zBU_Nut_Allergy_Details__c', label: 'Nut Allergy Details', type: 'textarea', length: 32768, helpText: 'What the registrant told us about their nut allergy.' },
      { name: 'zBU_Additional_Allergy__c', label: 'Additional Allergy', type: 'boolean', helpText: 'Checked if the registrant has another allergy.' },
      { name: 'zBU_Additional_Allergy_Details__c', label: 'Additional Allergy Details', type: 'textarea', length: 32768, helpText: 'What the registrant told us about their other allergies.' },
      { name: 'zBU_Accommodation_Details__c', label: 'Accommodation Details', type: 'textarea', length: 32768, helpText: 'What the registrant told us about their accommodation needs.' },
      { name: 'zBU_Additional_Accommodations__c', label: 'Additional Accommodations', type: 'textarea', length: 32768, helpText: 'Any other accommodation the registrant asked for.' },
      { name: 'zBU_Emergency_Contact_Name__c', label: 'Emergency Contact Name', type: 'string', length: 255, helpText: 'Who to contact in an emergency during the event.' },
      { name: 'zBU_Emergency_Contact_Phone__c', label: 'Emergency Contact Phone', type: 'phone', length: 40, helpText: 'The emergency contact\'s phone number.' },
      { name: 'zBU_Participant_Sign_Off__c', label: 'Participant Sign Off', type: 'string', length: 255, helpText: 'The name the registrant typed to accept the participation responsibilities.' },
      { name: 'zBU_Visited_Campus__c', label: 'Visited Campus', type: 'boolean', helpText: 'Checked if the registrant has visited campus before.' },
      { name: 'zBU_Interested_In_Campus_Tour__c', label: 'Interested In Campus Tour', type: 'boolean', helpText: 'Checked if the registrant wants the optional campus tour.' },
    ];

    let registrationId: string | null = null;

    await test.step('All 20 fields exist with correct type/length/values and help text matching word for word', async () => {
      expect(ORIENTATION_FIELD_SPECS.length, 'This table should list exactly the 20 fields UEP-2853\'s own scope calls for').toBe(20);

      const describe = await describeObject('Summit_Events_Registration__c', accessToken);
      for (const spec of ORIENTATION_FIELD_SPECS) {
        const field = describe.fields.find((f: any) => f.name === spec.name);
        expect(field, `${spec.name} not found on Summit_Events_Registration__c`).toBeTruthy();
        expect(field.label, `${spec.name} label mismatch`).toBe(spec.label);
        expect(field.type, `${spec.name} type mismatch`).toBe(spec.type);
        if (spec.length !== undefined) {
          expect(field.length, `${spec.name} length mismatch`).toBe(spec.length);
        }
        expect(field.inlineHelpText, `${spec.name} help text mismatch`).toBe(spec.helpText);
      }

      const diningNeeds = describe.fields.find((f: any) => f.name === 'zBU_Dining_Needs__c');
      expect(diningNeeds.picklistValues.map((p: any) => p.value), 'Dining Needs should offer exactly Yes/No').toEqual(['Yes', 'No']);
    });

    await test.step('Long-text fields accept long text; Dairy Allergy Details stays capped at 255; phone numbers save exactly as typed', async () => {
      registrationId = await createRecord('Summit_Events_Registration__c', {
        Event_Instance__c: instance.Id,
        Registrant_First_Name__c: 'OrientAutomation',
        Registrant_Last_Name__c: 'AnswerFieldsTest',
        Registrant_Email__c: `orient.answers.${Date.now()}@bu.edu`,
      }, accessToken);
      expect(registrationId, 'Throwaway Summit_Events_Registration__c did not create').toBeTruthy();

      // 300 chars safely exceeds the real prod high-water marks UEP-2853's
      // own description cites (31 accommodation / 26 nut answers past 255).
      const longText = 'A'.repeat(300);
      await updateRecord('Summit_Events_Registration__c', registrationId!, {
        zBU_Accommodation_Details__c: longText,
        zBU_Nut_Allergy_Details__c: longText,
      }, accessToken);
      const [afterLongText] = await runSOQL(
        `SELECT zBU_Accommodation_Details__c, zBU_Nut_Allergy_Details__c FROM Summit_Events_Registration__c WHERE Id = '${registrationId}'`,
        accessToken
      );
      expect(afterLongText.zBU_Accommodation_Details__c.length, 'Accommodation Details should accept the full 300 chars, not silently truncate').toBe(300);
      expect(afterLongText.zBU_Nut_Allergy_Details__c.length, 'Nut Allergy Details should accept the full 300 chars, not silently truncate').toBe(300);

      await expectSalesforceRejection(
        updateRecord('Summit_Events_Registration__c', registrationId!, { zBU_Dairy_Allergy_Details__c: longText }, accessToken),
        /data value too large.*max length=255/
      );

      await updateRecord('Summit_Events_Registration__c', registrationId!, { zBU_Emergency_Contact_Phone__c: '617-555-0101' }, accessToken);
      const [afterPhone] = await runSOQL(
        `SELECT zBU_Emergency_Contact_Phone__c FROM Summit_Events_Registration__c WHERE Id = '${registrationId}'`,
        accessToken
      );
      expect(afterPhone.zBU_Emergency_Contact_Phone__c, 'Phone number should save exactly as typed, with no reformatting').toBe('617-555-0101');
    });

    if (registrationId) {
      await deleteRecord('Summit_Events_Registration__c', registrationId, accessToken);
    }
  });

  // ── JIRA STORY: UEP-2869 (PPV) — Add Orientation as a Responsible
  // Department and Make the Field Required ──
  // Validation points covered in this scenario:
  //   1. 'Orientation' is an available, active Responsible Department value.
  //   2. An existing event that already has a department continues to save
  //      fine under the new rule.
  // ──────────────────────────────────────────────────────────────
  //
  // [ORIENT-003] Confirmed live 2026-12-08: zBU_Responsible_Department__c's
  // picklist includes 'Orientation' as an active (not retired) value. The
  // field's own describe shows nillable=true at the API layer — so the
  // "blank is blocked" half of this story is split into its own dedicated
  // [ORIENT-003 cont.] test below, matching this spec file's own
  // SETUP-010-cont./SETUP-011-cont. precedent for splitting one case across
  // two test()s when part of it needs different handling.
  test('[ORIENT-003] \'Orientation\' is an available, active Responsible Department value, and an existing event that already has one is unaffected', async () => {
    const accessToken = await getSFAccessToken();

    await test.step('\'Orientation\' is an available, active value on Responsible Department', async () => {
      const describe = await describeObject('Summit_Events__c', accessToken);
      const field = describe.fields.find((f: any) => f.name === 'zBU_Responsible_Department__c');
      expect(field, 'zBU_Responsible_Department__c not found on Summit_Events__c').toBeTruthy();

      const orientationValue = field.picklistValues.find((p: any) => p.value === 'Orientation');
      expect(orientationValue, '\'Orientation\' is not a listed Responsible Department value').toBeTruthy();
      expect(orientationValue.active, '\'Orientation\' should be an active (selectable) value, not a retired one').toBe(true);
    });

    await test.step('An existing event that already has a department continues to save fine', async () => {
      const [event] = await runSOQL(
        `SELECT Id FROM Summit_Events__c WHERE Event_Name__c = '${FIXTURE_EVENT_NAME}' LIMIT 1`,
        accessToken
      );
      expect(event, `"${FIXTURE_EVENT_NAME}" was not found`).toBeTruthy();

      await updateRecord('Summit_Events__c', event.Id, { zBU_Responsible_Department__c: 'Orientation' }, accessToken);
      const [afterSet] = await runSOQL(`SELECT zBU_Responsible_Department__c FROM Summit_Events__c WHERE Id = '${event.Id}'`, accessToken);
      expect(afterSet.zBU_Responsible_Department__c).toBe('Orientation');

      // A repeat save on the same already-departmented event isn't newly
      // blocked by the new rule either.
      await updateRecord('Summit_Events__c', event.Id, { zBU_Responsible_Department__c: 'Orientation' }, accessToken);
      const [afterResave] = await runSOQL(`SELECT zBU_Responsible_Department__c FROM Summit_Events__c WHERE Id = '${event.Id}'`, accessToken);
      expect(afterResave.zBU_Responsible_Department__c, 'Re-saving an already-departmented event should not be blocked').toBe('Orientation');

      // Revert — SETUP-001's own Region/Area step resets this same field to
      // null at the start of its own run regardless, but revert here too for
      // hygiene so this shared fixture isn't left in a changed state if
      // SETUP-001 never runs afterward.
      await updateRecord('Summit_Events__c', event.Id, { zBU_Responsible_Department__c: null }, accessToken);
    });
  });

  // [ORIENT-003 cont.] CONFIRMED LIVE 2026-12-08 via direct API create (not
  // a page-layout/UI assumption): a brand-new Summit_Events__c with
  // zBU_Responsible_Department__c left blank saves successfully for BOTH
  // Event_Status__c = 'Draft' and 'Active' — the field's own describe also
  // shows nillable=true at the API layer. This contradicts UEP-2869's own
  // "Decided 11-02: ... make Responsible Department required" scope. If this
  // is only enforced via the Lightning page layout's "Required" checkbox
  // (UI-only — does not block a direct API insert the way a true
  // field-level-required or validation-rule setting would), that is a real,
  // separate gap from what was decided and worth a quick Object Manager
  // check (Setup -> Object Manager -> Summit Events -> Fields &
  // Relationships -> Responsible Department) to confirm whether any
  // validation rule exists at all. Matches this suite's own convention
  // (MLVL-002, DON-005, SESS speaker-name, UEP-SUMMIT-64/87) for "the story
  // says X, live behavior is Y". Remove test.fail() once the rule is
  // actually enforced (the two inner expect(...).toBeNull() calls will then
  // start passing, since the creates will be rejected instead of succeeding).
  test('[ORIENT-003 cont.] Saving a new event with Responsible Department blank is blocked', async () => {
    test.fail(true, 'Org-side (or not yet deployed to this sandbox): a new Summit_Events__c with zBU_Responsible_Department__c blank saves successfully for both Draft and Active status — confirmed live 2026-12-08. UEP-2869\'s "make the field required" decision is not enforced at the API layer on ueptest.');
    await tag('known-issue');
    await label('knownIssue', 'ORIENT-003: Responsible Department accepts a blank value on event creation, contradicting UEP-2869\'s decided scope');

    const accessToken = await getSFAccessToken();
    const today = new Date();
    const start = new Date(today.getTime() + 20 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const end = new Date(today.getTime() + 21 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    await test.step('Known-broken: a blank-Department Draft event should be rejected', async () => {
      const draftName = `ORIENT-003 Blank Dept Draft ${Date.now()}`;
      let draftId: string | null = null;
      try {
        draftId = await createRecord('Summit_Events__c', {
          Name: draftName, Event_Name__c: draftName, Event_Status__c: 'Draft',
          Start_Date__c: start, End_Date__c: end,
        }, accessToken);
      } catch {
        draftId = null; // the correct/expected behavior once UEP-2869's rule is actually enforced
      }
      expect(draftId, 'A Draft event with no Responsible Department should be rejected once UEP-2869\'s rule is enforced').toBeNull();
      if (draftId) await deleteRecord('Summit_Events__c', draftId, accessToken);
    });

    await test.step('Known-broken: a blank-Department Active event should be rejected', async () => {
      const activeName = `ORIENT-003 Blank Dept Active ${Date.now()}`;
      let activeId: string | null = null;
      try {
        activeId = await createRecord('Summit_Events__c', {
          Name: activeName, Event_Name__c: activeName, Event_Status__c: 'Active',
          Event_Fee__c: 0, Start_Date__c: start, End_Date__c: end,
        }, accessToken);
      } catch {
        activeId = null;
      }
      expect(activeId, 'An Active event with no Responsible Department should be rejected once UEP-2869\'s rule is enforced').toBeNull();
      if (activeId) await deleteRecord('Summit_Events__c', activeId, accessToken);
    });
  });

});
