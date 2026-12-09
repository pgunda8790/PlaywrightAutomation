import { getSFAccessToken } from "../sfJwtAuth";
import { runSOQL, createRecord, updateRecord, describeObject } from "../apiHelper";
import { readExcelData } from "../excelReader";
import { getSummitRegistrationRows, matchSummitEventByName } from "./summitRegistrationHelper";

// Fields confirmed field-by-field against the "Edit BU Summit Events" layout.
// These are the defaults used when a given field's column is absent from (or
// blank in) a "Summit Event Creation" Excel row — put a column in the sheet
// only for the fields that actually vary for that scenario (Free/Paid/Guest/…);
// everything else falls back to these.
// Name / Event_Name__c are deliberately NOT here — they're the one thing that
// must change per scenario (FreeEvent/PaidEvent/…), so they're required
// straight from the Excel row instead of silently falling back to a shared
// default (which would create duplicate/ambiguous event names).
const FIXED_SUMMIT_EVENT_FIELDS: Record<string, any> = {
  Event_Type__c: 'Visit',
  Event_Status__c: 'Active',
  Template__c: 'GeneralSLDS',
  Event_Home_Link_Title__c: 'Event Home',
  Feed_Registration_Button_Text__c: 'Register',
  zBU_Currency__c: 'USD',
  Multi_Level_Event__c: false,

  Location_Type__c: 'Online',
  Location_Title__c: 'Boston University',
  Location_Address__c: 'Boston University',
  Building__c: "O'Shaghnessy-Frey Library Center",

  // Filter_Category__c is deliberately NOT defaulted here — it varies per
  // scenario (Public/Alumni/Graduate/Undergraduate), so every "Summit Event
  // Creation" row must supply its own value instead of silently inheriting one.

  Event_description__c:
    'The BU Summit Event is a collaborative gathering designed to bring teams, leaders, and stakeholders together to share insights, discuss business strategies, and strengthen cross-functional collaboration. The event features engaging sessions, knowledge sharing, networking opportunities, and discussions focused on innovation, growth, and achieving organizational goals.',
  Event_Short_Listing_Description__c:
    'BU Summit Event shortlisting is conducted to identify and select the most relevant participants, sessions, and opportunities that align with the event objectives. The process ensures effective collaboration, meaningful engagement, and maximum value for attendees through structured evaluation and selection criteria.',
  Event_Footer__c:
    '2026 BU Summit Events. All rights reserved. Designed to encourage collaboration, innovation, and business excellence.',
  Event_Full_Text__c: 'BU Summit Events is closed',

  Display_Guest_Registration__c: true,
  Guest_Tables_Available__c: false,
  Guest_Max_Amount__c: 10,
  Guest_Registration_Add_Button_Label__c: 'Register a Guest',
  No_Guest_Registrations_Added_Message__c: 'No Guests Added',
  Guest_Unsaved_Modal_Text__c:
    'You have unsaved Guest information entered. Select Cancel to finish adding your guests.',
  Guest_Unsaved_Cancel_Label__c: 'Cancel',
  Guest_Unsaved_Continue_Label__c: 'Continue',

  Guest_Registration_Title__c: 'BU Summit Event – Guest Registration',
  Guest_Registration_Description__c: 'Guest registration for participation in the event and related activity',
  Event_Guest_Submit_List_Label__c: 'Guest List',

  Event_Confirmation_Title__c: 'BU Event Confirmation',
  Event_Cancel_Review_Title__c: 'Cancellation',
  // Rich text field — Salesforce stores/returns these as HTML even via API.
  // [UEP-SUMMIT-03] checks this is non-blank, so it needs a real default
  // same as Event_Cancel_Review_Title__c just above, not just that field.
  Event_Cancel_Review_Description__c:
    '<p>Are you sure you want to cancel your event registration? This action cannot be undone.</p>',
  Event_Submit_Title__c: 'Submit',

  // Lead_matching_rules__c is deliberately omitted — leaving it unset keeps
  // Lead matching disabled, which is required for the Contact-matching values
  // below to pass Must_Skip_Contact_Create_to_match_Lead.
  Contact_Matching_Rules__c: 'Use Salesforce Duplicate Rule (Person Account)',
  Contact_Creation_Duplicate_Rule__c: 'Person Account Creation',
  Custom_Metadata_Contact_Matching_Method__c: 'Admissions',
  Contact_Matching_No_Match_Behavior__c: 'Create Contact',
  Contact_Matching_Multiple_Match_Behavior__c: 'Match with most recently modified',

  // [UEP-SUMMIT-26] Verify addition of Stripe configuration during creation of summit events.
  Payment_Gateway__c: 'SummitEventsStripePayment',

  Display_Optional_Donation__c: true,
  Donation_Suggested_Amount_List__c: '0\n10\n20\n30',
  Donation_Title__c: 'Donation for Community Support Initiatives',

  // Placeholder 10-digit value — org enforces "Cost Center Code is required
  // before an Active event can charge a fee" (confirmed live 2026-11-11: the
  // rule only fires for Event_Status__c='Active' + Event_Fee__c>0 — a Draft
  // event with the same fee and no code saves fine), and no Excel row
  // supplies a real one. Swap for an actual Cost Center Code once one is
  // confirmed with finance/SF admin.
  zBU_Cost_Center_Code__c: '0000000000',
};

// Instance-level fixed defaults — reusable across every event's instance.
// Instance_Title__c is deliberately NOT here (unlike Instance_Short_Description__c,
// which is fine to duplicate) — the public events site (as of the 2026-09
// /s/eventshome redesign) renders only the instance title on its card/list,
// not "EventName - InstanceTitle" like the old /alumni page did. A shared
// "Chess Competition" title across every event's instance made cards
// indistinguishable there. buildSummitEventInstanceFields() below defaults
// it to the parent event's own Name instead, which is already guaranteed
// unique per event.
const FIXED_INSTANCE_FIELDS: Record<string, any> = {
  Active_Status__c: 'Active',
  Instance_Short_Description__c: 'Play Chess, win goodies',
  Capacity_Control__c: 'Registrants plus Guests',
  Capacity__c: 1000,
  Instance_Time_Zone__c: 'Central Daylight Time (America/Chicago)',
  Instance_Start_Time__c: '09:00:00.000Z',
  Instance_End_Time__c: '17:00:00.000Z',
  Attendee_List__c: false,
  Private_Instance__c: false,
};

// Excel-column typing — anything not listed here is treated as plain text.
const BOOLEAN_FIELDS = new Set([
  'Multi_Level_Event__c',
  'Display_Guest_Registration__c',
  'Guest_Tables_Available__c',
  'Display_Optional_Donation__c',
  'Attendee_List__c',
  'Private_Instance__c',
]);
const NUMBER_FIELDS = new Set(['Guest_Max_Amount__c', 'Event_Fee__c', 'Event_Fee_Additional__c', 'Capacity__c', 'Event_Fee_Override__c']);
const DATE_FIELDS = new Set(['Start_Date__c', 'End_Date__c', 'Instance_Start_Date__c', 'Instance_End_Date__c']);

// Columns that drive test-row selection, not Salesforce fields — stripped before create.
const CONTROL_COLUMNS = new Set(['execute', 'Org']);

// Orgs this suite is allowed to write self-heal/reconciliation changes against.
// All 4 are sandboxes (config/environments.json) — deliberately an explicit
// list, not "every configured env", so a future real env (e.g. an actual
// "prod" entry) is safe-by-default and must be added here on purpose before
// any self-heal write path can touch it.
const SELF_HEAL_ENVS = new Set(['sptest', 'ueptest', 'spdevint', 'uepdevint']);

// Call immediately before any self-heal/reconciliation PATCH. Only gates
// writes — read-only checks (existence, diffing) always run regardless of
// env, so a run against an unlisted env still tells you what's out of sync,
// it just refuses to fix it.
function assertSelfHealAllowed(context: string): void {
  const targetEnv = process.env.TARGET_ENV;
  if (!targetEnv || !SELF_HEAL_ENVS.has(targetEnv)) {
    throw new Error(
      `Self-heal blocked: TARGET_ENV "${targetEnv}" is not in the self-heal allow-list ` +
        `(${[...SELF_HEAL_ENVS].join(', ')}). Refusing to write (${context}). ` +
        `Add this env to SELF_HEAL_ENVS in summitEventSetupHelper.ts if that's intentional.`
    );
  }
}

// Picklist fields where a write must match an existing active picklist value
// exactly. Salesforce doesn't reject an unrestricted picklist write that
// doesn't match — it silently adds the submitted text as a new value with
// whatever label was sent, which is how a Payment_Gateway__c write ends up
// producing a second "Stripe Payment" entry in the dropdown that isn't wired
// to the org's real, working Stripe configuration. Validate before every
// write instead of letting Salesforce mint a duplicate.
const VALIDATED_PICKLIST_FIELDS: Record<string, string[]> = {
  Summit_Events__c: ['Payment_Gateway__c', 'Filter_Category__c', 'Event_Status__c'],
};

// For fields whose exact active-picklist label can vary by org/environment,
// a keyword to fall back to matching by substring (case-insensitive) instead
// of requiring an exact match — e.g. one org's Stripe gateway option might be
// labeled "Stripe Payment", another's "SummitEventsStripePayment".
const PICKLIST_FUZZY_KEYWORDS: Record<string, string> = {
  'Summit_Events__c.Payment_Gateway__c': 'stripe',
  // The Excel row's configured value is "Young Alumni" (switched from the
  // now-inactive "All-Alumni" — confirmed live on ueptest 2026-09-30, it had
  // been dropped from the active picklist entirely). This keyword is a
  // safety net for the same org-to-org label drift as Payment_Gateway__c
  // above, in case another org's active label for this category still
  // differs from "Young Alumni".
  'Summit_Events__c.Filter_Category__c': 'alumni',
};

const activePicklistValueCache = new Map<string, string[]>();

async function getActivePicklistValues(objectApiName: string, fieldName: string, accessToken: string): Promise<string[]> {
  const cacheKey = `${objectApiName}.${fieldName}`;
  const cached = activePicklistValueCache.get(cacheKey);
  if (cached) return cached;

  const describe = await describeObject(objectApiName, accessToken);
  const field = describe.fields.find((f: any) => f.name === fieldName);
  if (!field) {
    throw new Error(`Field "${fieldName}" not found on ${objectApiName} describe — check the field API name.`);
  }

  const values = (field.picklistValues ?? []).filter((pv: any) => pv.active).map((pv: any) => pv.value);
  activePicklistValueCache.set(cacheKey, values);
  return values;
}

// Refuses to write any VALIDATED_PICKLIST_FIELDS entry that isn't already an
// existing active picklist value on the org, instead of letting Salesforce
// silently add a duplicate. If the configured value isn't an exact match but
// a PICKLIST_FUZZY_KEYWORDS entry exists for this field, resolves to whichever
// active value contains that keyword and mutates `fields` in place to use it
// — e.g. a hardcoded "Stripe Payment" default resolves to this org's actual
// "SummitEventsStripePayment" label instead of failing outright. Call this
// immediately before createRecord/updateRecord for any object listed in
// VALIDATED_PICKLIST_FIELDS.
async function assertValidPicklistValues(
  objectApiName: string,
  fields: Record<string, any>,
  accessToken: string
): Promise<void> {
  const fieldsToCheck = VALIDATED_PICKLIST_FIELDS[objectApiName];
  if (!fieldsToCheck) return;

  for (const fieldName of fieldsToCheck) {
    if (!(fieldName in fields)) continue;

    const value = fields[fieldName];
    const validValues = await getActivePicklistValues(objectApiName, fieldName, accessToken);
    if (validValues.includes(value)) continue;

    const keyword = PICKLIST_FUZZY_KEYWORDS[`${objectApiName}.${fieldName}`];
    const fuzzyMatch = keyword
      ? validValues.find((v) => v.toLowerCase().includes(keyword.toLowerCase()))
      : undefined;

    if (fuzzyMatch) {
      console.log(
        `ℹ️ ${objectApiName}.${fieldName} value "${value}" not found — using active picklist value "${fuzzyMatch}" (matched by "${keyword}") instead.`
      );
      fields[fieldName] = fuzzyMatch;
      continue;
    }

    throw new Error(
      `${objectApiName}.${fieldName} value "${value}" is not an existing active picklist value on this org ` +
        `(active values: ${validValues.join(', ') || '<none>'}). Refusing to write — this would silently create ` +
        `a duplicate picklist entry in Salesforce instead of using the real, already-configured one.`
    );
  }
}

function parseBoolean(raw: any): boolean {
  if (typeof raw === 'boolean') return raw;
  const normalized = String(raw).trim().toLowerCase();
  return ['true', 'yes', 'y', '1'].includes(normalized);
}

function parseExcelDate(raw: any): string {
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);

  if (typeof raw === 'number') {
    // Excel serial date (days since 1899-12-30)
    const ms = Math.round((raw - 25569) * 86400 * 1000);
    return new Date(ms).toISOString().slice(0, 10);
  }

  const str = String(raw).trim();
  // Already ISO (YYYY-MM-DD)
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  // M/D/YYYY or MM/DD/YYYY
  const match = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) {
    const [, month, day, year] = match;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }

  throw new Error(`Could not parse date value "${raw}" — expected M/D/YYYY or YYYY-MM-DD`);
}

function coerceField(fieldName: string, raw: any): any {
  if (BOOLEAN_FIELDS.has(fieldName)) return parseBoolean(raw);
  if (NUMBER_FIELDS.has(fieldName)) return typeof raw === 'number' ? raw : parseFloat(String(raw));
  if (DATE_FIELDS.has(fieldName)) return parseExcelDate(raw);
  return String(raw).trim();
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// Adds one calendar month, clamping day-of-month overflow (e.g. Jan 31 -> Feb 28,
// not Mar 3) so "1 month after Start" always lands in the right month.
function addOneMonth(date: Date): Date {
  const result = new Date(date);
  const day = result.getDate();
  result.setMonth(result.getMonth() + 1);
  if (result.getDate() !== day) result.setDate(0);
  return result;
}

// Default date window: Start = today + 15 days, End = Start + 1 month.
// Shared by the event (Start_Date__c/End_Date__c) and its instance
// (Instance_Start_Date__c/Instance_End_Date__c) so they line up.
function getDefaultDateWindow(): { start: string; end: string } {
  const start = new Date();
  start.setDate(start.getDate() + 15);
  const end = addOneMonth(start);

  return { start: formatDate(start), end: formatDate(end) };
}

// Reads the "Summit Event Creation" tab from summitEvents_test_data.xlsx.
// One row per scenario (FreeEvent, PaidEvent, GuestEvent, …) — header = the
// Summit_Events__c API field name for every column you want to control for
// that row; anything omitted (blank cell or missing column) falls back to
// FIXED_SUMMIT_EVENT_FIELDS. `execute` is a control column, stripped before
// create — no Org filter here (unlike the "Summit Registration" tab): a
// check-then-create/update against Summit_Events__c behaves the same no
// matter which org TARGET_ENV points at, so rows aren't org-specific.
export function getSummitEventCreationRows(): Record<string, any>[] {
  const allRows = readExcelData('summitEvents_test_data.xlsx', 'Summit Event Creation', false);
  return allRows.filter((row: any) => row.execute === 'yes');
}

// Merges an Excel row over the fixed defaults, coercing each present column
// to the right type, and drops control columns / blank cells.
// Throws if the row has no Name — every scenario needs its own distinct name,
// so there's no safe shared fallback for it.
export function buildSummitEventFields(row: Record<string, any> = {}): Record<string, any> {
  const name = row.Name;
  if (!name || String(name).trim() === '') {
    throw new Error('Summit Event Creation row is missing "Name" — every event row needs its own distinct name.');
  }

  const { start, end } = getDefaultDateWindow();
  const fields: Record<string, any> = { ...FIXED_SUMMIT_EVENT_FIELDS, Start_Date__c: start, End_Date__c: end };

  for (const [key, value] of Object.entries(row)) {
    if (CONTROL_COLUMNS.has(key)) continue;
    if (value === undefined || value === null || value === '') continue;
    fields[key] = coerceField(key, value);
  }

  if (!fields.Event_Name__c) {
    fields.Event_Name__c = fields.Name;
  }

  // [UEP-SUMMIT-09] A Multi-Level Event requires a Multi-Level Registration
  // URL to save — the events-list page builds its card's "Register" link as
  // exactly "<this value>?eventId=<Id>" (confirmed live 2026-10-28 on
  // ueptest: an existing Multi-Level event, "TW Tess Paid", resolves to
  // ".../engage/events/multi-level-event-registration?eventId=..."). No Excel
  // row supplies one (this sheet isn't env-specific — see
  // getSummitEventCreationRows), so default it to this same org's own public
  // events site + that confirmed path, rather than a static cross-env value.
  if (fields.Multi_Level_Event__c && !fields.Multi_Level_Registration_URL__c) {
    fields.Multi_Level_Registration_URL__c = `${String(process.env.summitEventUrl).replace(/\/$/, '')}/events/multi-level-event-registration`;
  }

  return fields;
}

// Existence check for a Summit_Events_Fee_Allocation__c by exact Name. This
// object has no lookup back to Summit_Events__c — it's a standalone,
// reusable "fund" record that any number of events can point their
// Donation_Allocation_N__c at, same as a real-world donation cause (e.g.
// "Child Support") isn't scoped to one event.
export async function checkSummitEventFeeAllocationExists(name: string): Promise<{ Id: string; Name: string; zBU_Active__c: boolean } | null> {
  const accessToken = await getSFAccessToken();

  const records = await runSOQL(`SELECT Id, Name, zBU_Active__c FROM Summit_Events_Fee_Allocation__c`, accessToken);
  const matched = records.find((r: any) => r.Name.toLowerCase() === name.toLowerCase());

  return matched ?? null;
}

// Creates a Summit_Events_Fee_Allocation__c record — the object behind the
// "Donation Allocation 1-5" lookups in the event's Donation Configuration
// section. Per live describe, Name and zBU_Active__c are the only fields
// beyond system fields. zBU_Active__c must be set true on create — the
// "Donation_Allocation_Active" validation rule on Summit_Events__c (added
// 2026-09-23) rejects any save of an event linking an inactive fund. Only
// call this after confirming via checkSummitEventFeeAllocationExists() that
// no matching allocation already exists — see ensureSummitEventFeeAllocation()
// for the check-then-create entry point every other caller should use instead.
export async function createSummitEventFeeAllocation(name: string): Promise<string> {
  const accessToken = await getSFAccessToken();
  const id = await createRecord('Summit_Events_Fee_Allocation__c', { Name: name, zBU_Active__c: true }, accessToken);

  console.log(`✅ Created Summit_Events_Fee_Allocation__c "${name}" | Id: ${id}`);
  return id;
}

// [UEP-SUMMIT-67] Verify Donation section fields are populated and Summit Events Fee
// Allocation records are created successfully.
// Check-then-create entry point for a named Fee Allocation — reuses an
// existing record by exact name instead of minting a duplicate, so multiple
// events sharing the same allocation name (e.g. two events both donating to
// "Child Support") correctly share one record. Also self-heals an existing
// match that's gone inactive (e.g. created before zBU_Active__c was wired in
// above) — the "Donation_Allocation_Active" rule fails the parent event's
// save otherwise, even when the link itself is already correct.
export async function ensureSummitEventFeeAllocation(name: string): Promise<string> {
  const existing = await checkSummitEventFeeAllocationExists(name);
  if (existing) {
    if (!existing.zBU_Active__c) {
      assertSelfHealAllowed(`reactivate Summit_Events_Fee_Allocation__c ${existing.Id} ("${name}")`);
      const accessToken = await getSFAccessToken();
      await updateRecord('Summit_Events_Fee_Allocation__c', existing.Id, { zBU_Active__c: true }, accessToken);
      console.log(`🔧 Reactivated Summit_Events_Fee_Allocation__c "${name}" (${existing.Id})`);
    } else {
      console.log(`Summit_Events_Fee_Allocation__c "${name}" already exists — reusing Id: ${existing.Id}`);
    }
    return existing.Id;
  }
  return createSummitEventFeeAllocation(name);
}

// The 5 Donation Allocation lookup fields, in slot order.
const DONATION_ALLOCATION_FIELD_NAMES = [
  'Donation_Allocation_1__c',
  'Donation_Allocation_2__c',
  'Donation_Allocation_3__c',
  'Donation_Allocation_4__c',
  'Donation_Allocation_5__c',
];

// Every donation-enabled event defaults to exactly 1 allocation, the shared
// "Child Support" record — reused across events instead of minting a
// uniquely-named allocation per event, so every scenario points at the same
// fund. Listed here are the exceptions that need additional named
// allocations beyond the shared default — e.g. proving multi-allocation
// wiring works for at least one real scenario, per user request.
const DONATION_ALLOCATION_NAME_OVERRIDES: Record<string, string[]> = {
  'All Features Event Automation': ['Child Support', 'Scholarship Fund'],
};

function getDonationAllocationNames(eventName: string): string[] {
  return DONATION_ALLOCATION_NAME_OVERRIDES[eventName] ?? ['Child Support'];
}

// Creates a Summit_Events__c record from an Excel row (see getSummitEventCreationRows).
// Only call this after confirming via checkSummitEventExists() that no matching
// event already exists.
export async function createSummitEvent(row: Record<string, any> = {}): Promise<string> {
  const fields = buildSummitEventFields(row);

  // A donation-enabled event needs at least one Fee Allocation wired into
  // Donation_Allocation_1__c (more, for the exceptions in
  // DONATION_ALLOCATION_NAME_OVERRIDES) — mirrors the manual "New Summit
  // Events Fee Allocation" step in the Donation Configuration section of the
  // event edit layout. Skipped per-slot if the row already supplies its own
  // allocation Id there.
  if (fields.Display_Optional_Donation__c) {
    const allocationNames = getDonationAllocationNames(fields.Name);
    for (let i = 0; i < allocationNames.length; i++) {
      const fieldName = DONATION_ALLOCATION_FIELD_NAMES[i];
      if (!fields[fieldName]) {
        fields[fieldName] = await ensureSummitEventFeeAllocation(allocationNames[i]);
      }
    }
  }

  const accessToken = await getSFAccessToken();
  await assertValidPicklistValues('Summit_Events__c', fields, accessToken);
  const eventId = await createRecord('Summit_Events__c', fields, accessToken);

  console.log(`✅ Created Summit_Events__c "${fields.Name}" | Id: ${eventId}`);
  return eventId;
}

// Existence check, date-agnostic — step 1 of the setup flow. Matched via
// matchSummitEventByName (see its own comment in summitRegistrationHelper.ts
// for why this prefers Event_Name__c over pattern-matching the
// Salesforce-mangled Name field) — critical here specifically, since this
// function decides whether ensureSummitEventReady reuses an existing event
// or creates a brand-new one; a missed match here creates a duplicate.
export async function checkSummitEventExists(eventName: string): Promise<{ Id: string; Name: string } | null> {
  const accessToken = await getSFAccessToken();

  const records = await runSOQL(`SELECT Id, Name, Event_Name__c FROM Summit_Events__c`, accessToken);
  const matched = matchSummitEventByName(records, eventName);

  return matched ?? null;
}

// Fields worth diffing on an *existing* Summit_Events__c record. Deliberately
// scoped down to what registration-flow assertions actually depend on (fee
// amounts, event type/status, payment gateway, donation/guest config) rather
// than every column on the "Edit BU Summit Events" layout — a full-schema
// diff would flag drift on things no spec ever checks (owner, description,
// footer text, …) and just create maintenance noise.
const RECONCILABLE_EVENT_FIELDS = [
  'Event_Type__c',
  'Event_Status__c',
  'Event_Fee__c',
  'Event_Fee_Additional__c',
  'Payment_Gateway__c',
  'Filter_Category__c',
  'Display_Optional_Donation__c',
  'Donation_Suggested_Amount_List__c',
  'Display_Guest_Registration__c',
  'Guest_Max_Amount__c',
  'Multi_Level_Registration_URL__c',
  // [UEP-SUMMIT-03] checks this is configured — unlike the general
  // "description-ish" fields this list otherwise skips (see comment above),
  // this one is now actually depended on by a spec.
  'Event_Cancel_Review_Description__c',
  // [UEP-SUMMIT-81] "Additional Info Question" slot 1 — confirmed live
  // 2026-10-28 to be the real mechanism for a custom question on the main
  // attendee ("Your Information") step. NOT Summit_Events_Question__c (that
  // object only renders for Guest-type questions in this UI — a
  // Registrant-type question record was created and confirmed to render
  // nowhere). Type__c picklist values: 'Text box'/'Text box required',
  // 'Text area'/'Text area required', 'Pick-list'/'Pick-list required'.
  'Add_Info_Question_Type_1__c',
  'Add_Info_Question_Text_1__c',
  // PAY-007's "Currency Test Automation" fixture is the only row that ever
  // sets this column non-blank — added here so a stale value (e.g. from
  // before this column existed on the Creation sheet) self-heals instead of
  // silently sticking forever.
  'zBU_Currency__c',
];

// Type-aware equality for one field, reusing the same BOOLEAN_FIELDS/
// NUMBER_FIELDS classification coerceField() uses so a live SF boolean/number
// compares correctly against the Excel-row-derived expected value.
function valuesMatch(fieldName: string, expected: any, actual: any): boolean {
  if (BOOLEAN_FIELDS.has(fieldName)) return Boolean(expected) === Boolean(actual);
  if (NUMBER_FIELDS.has(fieldName)) return Number(expected) === Number(actual);
  return String(expected ?? '').trim() === String(actual ?? '').trim();
}

// Diffs the live Summit_Events__c record against what the matching Excel row
// (merged over FIXED_SUMMIT_EVENT_FIELDS) expects, and PATCHes only the
// fields that drifted — e.g. someone manually changed Payment_Gateway__c or
// flipped Display_Optional_Donation__c off after the event was first created.
// Scoped to RECONCILABLE_EVENT_FIELDS; no-ops (and skips the write entirely)
// if nothing drifted.
export async function reconcileSummitEventFields(event: { Id: string }, row: Record<string, any> = {}): Promise<void> {
  const expected = buildSummitEventFields(row);
  const accessToken = await getSFAccessToken();

  const allocationNames = getDonationAllocationNames(expected.Name);
  const allocationFieldsToCheck = DONATION_ALLOCATION_FIELD_NAMES.slice(0, allocationNames.length);

  const [live] = await runSOQL(
    `SELECT ${RECONCILABLE_EVENT_FIELDS.join(', ')}, ${allocationFieldsToCheck.join(', ')} FROM Summit_Events__c WHERE Id = '${event.Id}'`,
    accessToken
  );

  const changes: Record<string, any> = {};
  for (const field of RECONCILABLE_EVENT_FIELDS) {
    if (!(field in expected)) continue; // no expected value for this row — nothing to diff
    if (!valuesMatch(field, expected[field], live[field])) {
      changes[field] = expected[field];
    }
  }

  // Donation Allocation isn't diffed against a fixed expected value like the
  // fields above — each slot's expected Id depends on whether a record with
  // that exact name already exists, resolved (read-only, no writes yet)
  // per slot below. A slot needs fixing unless it's already linked to the
  // exact record matching its expected name AND that record is Active — this
  // catches a missing link, one that's set but wrong (e.g. pointing at a
  // stray allocation instead of the shared "Child Support" record), and one
  // that's correctly linked but has gone inactive (the "Donation_Allocation_Active"
  // rule on Summit_Events__c fails the whole event save otherwise, even
  // though the link itself needs no change).
  const allocationFixes: { fieldName: string; expectedName: string }[] = [];
  if (expected.Display_Optional_Donation__c) {
    for (let i = 0; i < allocationNames.length; i++) {
      const fieldName = allocationFieldsToCheck[i];
      const expectedName = allocationNames[i];
      const existingAllocation = await checkSummitEventFeeAllocationExists(expectedName);
      const alreadyCorrect =
        existingAllocation !== null &&
        live[fieldName] === existingAllocation.Id &&
        existingAllocation.zBU_Active__c;
      if (!alreadyCorrect) {
        allocationFixes.push({ fieldName, expectedName });
      }
    }
  }

  if (Object.keys(changes).length === 0 && allocationFixes.length === 0) {
    console.log(`Summit_Events__c ${event.Id} already matches expected fields — no reconciliation needed.`);
    return;
  }

  assertSelfHealAllowed(`update Summit_Events__c ${event.Id}`);

  for (const { fieldName, expectedName } of allocationFixes) {
    changes[fieldName] = await ensureSummitEventFeeAllocation(expectedName);
  }

  await assertValidPicklistValues('Summit_Events__c', changes, accessToken);
  await updateRecord('Summit_Events__c', event.Id, changes, accessToken);
  console.log(`🔧 Reconciled Summit_Events__c ${event.Id} — updated: ${Object.keys(changes).join(', ')}`);
}

// Looks the event up by name and PATCHes Event_Status__c only if it doesn't
// already match — shared by markSummitEventDraft/reactivateSummitEvent below.
// Looking up by name (rather than taking an Id) means callers can just reuse
// the same registerData?.EventName they already pass to ensureSummitEventReady,
// with no need to thread an eventId through module/describe-level state that
// wouldn't survive a retry spawning a fresh worker process.
// Retries once on a fresh access token before giving up — the known SF
// session-expiry flake (session can die mid-run) tends to land right on
// whichever API call happens to run last, which for a spec file is exactly
// this Draft flip in afterAll. Without a retry, that single flaky call is
// the difference between the event correctly parking in Draft and it being
// left Active in the org until the next run touches it.
async function setSummitEventStatusByName(eventName: string | undefined, status: 'Draft' | 'Active', attempt = 1): Promise<void> {
  if (!eventName || String(eventName).trim() === '') {
    console.log(`setSummitEventStatusByName called without an eventName — skipping.`);
    return;
  }

  try {
    const event = await checkSummitEventExists(eventName);
    if (!event) {
      console.log(`setSummitEventStatusByName: no Summit_Events__c found named "${eventName}" — skipping.`);
      return;
    }

    const accessToken = await getSFAccessToken();
    const [live] = await runSOQL(
      `SELECT Event_Status__c, Start_Date__c, End_Date__c FROM Summit_Events__c WHERE Id = '${event.Id}'`,
      accessToken
    );
    if (live?.Event_Status__c === status) {
      console.log(`Summit_Events__c ${event.Id} ("${eventName}") Event_Status__c already "${status}" — no-op.`);
      return;
    }

    assertSelfHealAllowed(`set Summit_Events__c ${event.Id} ("${eventName}") Event_Status__c to "${status}"`);

    const fields: Record<string, any> = { Event_Status__c: status };

    // A record left untouched since an earlier run can have a Start/End_Date__c
    // that's drifted into the past (the window is always "today + 15 days" at
    // creation time, not kept current afterwards). The org's validation rule
    // rejects ANY save — including just flipping Event_Status__c — while those
    // dates are stale, so a plain status-only PATCH fails outright (observed on
    // ueptest: "End Date cannot be in the past" / "Event Start Date cannot be
    // prior to Today"). Bundle a refreshed window into the same PATCH whenever
    // that's the case, rather than leaving the event stuck unable to be parked.
    const todayStr = formatDate(new Date());
    if (!live?.End_Date__c || String(live.End_Date__c) < todayStr) {
      const { start, end } = getDefaultDateWindow();
      fields.Start_Date__c = start;
      fields.End_Date__c = end;
      console.log(`Summit_Events__c ${event.Id} ("${eventName}") has a stale date window — refreshing Start_Date__c/End_Date__c alongside the status change.`);
    }

    await assertValidPicklistValues('Summit_Events__c', fields, accessToken);
    await updateRecord('Summit_Events__c', event.Id, fields, accessToken);
    console.log(`🔧 Summit_Events__c ${event.Id} ("${eventName}") Event_Status__c set to "${fields.Event_Status__c}".`);
  } catch (error: any) {
    if (attempt < 2) {
      console.log(`⚠️ setSummitEventStatusByName("${eventName}", "${status}") failed on attempt ${attempt} (${error?.message}) — retrying once.`);
      await setSummitEventStatusByName(eventName, status, attempt + 1);
      return;
    }
    throw error;
  }
}

// Call after a spec's full validation sequence completes, so the event
// doesn't sit around looking live in the shared sandbox between test runs.
// This is NOT a delete — the record (and its instance) stay exactly as they
// are, only Event_Status__c flips to Draft. reactivateSummitEvent() (or the
// next ensureSummitEventReady() self-heal, which already diffs Event_Status__c
// against FIXED_SUMMIT_EVENT_FIELDS' 'Active' via RECONCILABLE_EVENT_FIELDS)
// flips it back before the next run needs it.
export async function markSummitEventDraft(eventName: string | undefined): Promise<void> {
  await setSummitEventStatusByName(eventName, 'Draft');
}

// Call explicitly right before checking event availability (e.g. ahead of
// verifyEventAvailabilityAndDate), so a Draft-parked event is already back to
// Active before this run depends on it being so, rather than relying solely
// on ensureSummitEventReady's own Event_Status__c reconciliation.
export async function reactivateSummitEvent(eventName: string | undefined): Promise<void> {
  await setSummitEventStatusByName(eventName, 'Active');
}

// Safety net independent of any individual spec's own afterAll: parks every
// event the "Summit Registration" data sheet knows about back to Draft,
// no-op'ing (via setSummitEventStatusByName's own already-Draft check) on
// anything already parked. Meant to be run as its own one-off step (see
// scripts/adhoc/_draftAllSummitEvents.spec.ts) after a test run ends — including a
// run that was stopped mid-way or crashed before its own afterAll could fire,
// which is exactly when a spec's own markSummitEventDraft call never gets a
// chance to run. Tolerates one bad event without aborting the rest, since the
// whole point is to clean up as much as possible even when something's wrong.
export async function draftAllKnownSummitEvents(): Promise<{ eventName: string; error?: string }[]> {
  const rows: any[] = getSummitRegistrationRows();
  const uniqueNames = new Set<string>();
  for (const row of rows) {
    const name = row.EventName?.trim();
    if (name) uniqueNames.add(name);
  }
  const eventNames = [...uniqueNames];

  const results: { eventName: string; error?: string }[] = [];
  for (const eventName of eventNames) {
    try {
      await markSummitEventDraft(eventName);
      results.push({ eventName });
    } catch (error: any) {
      console.error(`❌ draftAllKnownSummitEvents: failed to draft "${eventName}": ${error?.message}`);
      results.push({ eventName, error: error?.message || String(error) });
    }
  }
  return results;
}

// Only these are real Summit_Events_Instance__c fields — the same row object
// passed in also carries event-level columns (Display_Guest_Registration__c,
// Event_Fee__c, College__c, …), which must NOT be copied onto the instance.
const INSTANCE_FIELD_NAMES = new Set([
  ...Object.keys(FIXED_INSTANCE_FIELDS),
  'Instance_Title__c',
  'Instance_Start_Date__c',
  'Instance_End_Date__c',
  // [Multi-Level Event Registration] Per-instance fee override — the field
  // behind the "Event Fee Override" the Edit layout shows on an instance, and
  // the one UEP-SUMMIT-64's fee-breakdown fixture actually drives. Only ever
  // populated by "Summit Event Instances" rows (see getSummitEventInstanceRows
  // below) — the single-instance flow's own row (from "Summit Event Creation")
  // never sets it, so this is a no-op there.
  'Event_Fee_Override__c',
]);

// Merges an Excel row over the fixed instance defaults, ignoring any column
// that isn't a real instance field (see INSTANCE_FIELD_NAMES above — the row
// is shared with the parent event and carries plenty of fields that don't
// exist on Summit_Events_Instance__c). Event__c is set from the parent
// event's Id, not from the row — it's a Salesforce Id, not something to
// hand-type into a spreadsheet. Instance_Title__c defaults to the parent
// event's own Name (unique per event, unlike the old shared "Chess
// Competition" default) — an explicit Instance_Title__c column on the row
// still overrides it via the merge loop below, same as any other field.
export function buildSummitEventInstanceFields(eventId: string, row: Record<string, any> = {}): Record<string, any> {
  if (!eventId || String(eventId).trim() === '') {
    throw new Error('buildSummitEventInstanceFields requires the parent Summit_Events__c Id.');
  }

  const { start, end } = getDefaultDateWindow();
  const fields: Record<string, any> = {
    ...FIXED_INSTANCE_FIELDS,
    Instance_Title__c: row.Name,
    Instance_Start_Date__c: start,
    Instance_End_Date__c: end,
  };

  for (const [key, value] of Object.entries(row)) {
    if (!INSTANCE_FIELD_NAMES.has(key)) continue;
    if (value === undefined || value === null || value === '') continue;
    fields[key] = coerceField(key, value);
  }

  fields.Event__c = eventId;
  return fields;
}

// Creates a Summit_Events_Instance__c linked to the given event. An event
// needs at least one Active instance to actually be visible/registerable —
// call this right after createSummitEvent() (or after confirming via
// checkSummitEventInstanceExists() that the event has no instance yet).
export async function createSummitEventInstance(eventId: string, row: Record<string, any> = {}): Promise<string> {
  const fields = buildSummitEventInstanceFields(eventId, row);
  const accessToken = await getSFAccessToken();
  const instanceId = await createRecord('Summit_Events_Instance__c', fields, accessToken);

  console.log(`✅ Created Summit_Events_Instance__c for Event ${eventId} | Id: ${instanceId}`);
  return instanceId;
}

// Existence check for the instance side — step 1 equivalent for Summit_Events_Instance__c.
export async function checkSummitEventInstanceExists(
  eventId: string
): Promise<{ Id: string; Active_Status__c: string; Instance_Start_Date__c: string } | null> {
  const accessToken = await getSFAccessToken();

  const records = await runSOQL(
    `SELECT Id, Active_Status__c, Instance_Start_Date__c
     FROM Summit_Events_Instance__c
     WHERE Event__c = '${eventId}'
     ORDER BY Instance_Start_Date__c DESC
     LIMIT 1`,
    accessToken
  );

  return records[0] ?? null;
}

// Existence check scoped to one named instance under an event — the
// multi-instance equivalent of checkSummitEventInstanceExists above (which
// only ever looks at the single most-recent instance, LIMIT 1, and so can't
// tell two sibling instances on the same Multi-Level Event apart). Exact
// match only, same reasoning as checkSummitEventQuestionExists.
export async function checkSummitEventInstanceByTitle(
  eventId: string,
  instanceTitle: string
): Promise<{ Id: string; Active_Status__c: string; Instance_Start_Date__c: string } | null> {
  const accessToken = await getSFAccessToken();

  const records = await runSOQL(
    `SELECT Id, Active_Status__c, Instance_Start_Date__c
     FROM Summit_Events_Instance__c
     WHERE Event__c = '${eventId}' AND Instance_Title__c = '${String(instanceTitle).replace(/'/g, "\\'")}'
     LIMIT 1`,
    accessToken
  );

  return records[0] ?? null;
}

// Instance fields worth diffing on an *existing* record — same scoping
// rationale as RECONCILABLE_EVENT_FIELDS. Dates are handled separately below
// (self-healed on staleness, not diffed against a fixed expected value —
// there is no "correct" static date, only "not stale").
const RECONCILABLE_INSTANCE_FIELDS = ['Active_Status__c', 'Capacity__c', 'Capacity_Control__c', 'Instance_Title__c', 'Event_Fee_Override__c'];

// Diffs the live Summit_Events_Instance__c against expected field values and
// self-heals its dates if they've gone stale, PATCHing only what's actually
// wrong:
//  - RECONCILABLE_INSTANCE_FIELDS drifted from the Excel row/defaults (e.g.
//    someone flipped Active_Status__c or changed Capacity__c by hand), and/or
//  - Instance_Start_Date__c is no longer in the future, in which case a fresh
//    Start/End window is computed (same getDefaultDateWindow() used at create
//    time) rather than trusting whatever static date it was created with —
//    any static date eventually goes stale. When dates are healed, the parent
//    event's own Start_Date__c/End_Date__c are re-synced to match, since the
//    two are meant to always line up.
export async function reconcileSummitEventInstanceFields(
  eventId: string,
  instanceId: string,
  row: Record<string, any> = {}
): Promise<void> {
  const accessToken = await getSFAccessToken();

  const fieldList = [...RECONCILABLE_INSTANCE_FIELDS, 'Instance_Start_Date__c', 'Instance_End_Date__c'].join(', ');
  const [live] = await runSOQL(
    `SELECT ${fieldList} FROM Summit_Events_Instance__c WHERE Id = '${instanceId}'`,
    accessToken
  );

  const changes: Record<string, any> = {};

  const todayStr = new Date().toISOString().slice(0, 10);
  if (!live.Instance_Start_Date__c || live.Instance_Start_Date__c < todayStr) {
    const { start, end } = getDefaultDateWindow();
    changes.Instance_Start_Date__c = start;
    changes.Instance_End_Date__c = end;
  }

  const expected = buildSummitEventInstanceFields(eventId, row);
  for (const field of RECONCILABLE_INSTANCE_FIELDS) {
    if (!(field in expected)) continue;
    if (!valuesMatch(field, expected[field], live[field])) {
      changes[field] = expected[field];
    }
  }

  if (Object.keys(changes).length === 0) {
    console.log(`Summit_Events_Instance__c ${instanceId} already matches expected fields — no reconciliation needed.`);
    return;
  }

  assertSelfHealAllowed(`update Summit_Events_Instance__c ${instanceId}`);

  // If the instance's dates need healing, widen the parent event's own
  // Start_Date__c/End_Date__c FIRST. A validation rule requires the
  // instance's End Date to fall within the parent event's date window, so
  // patching the instance first — while the parent still has its old,
  // narrower/stale window — gets rejected with "Instance End Date must fall
  // between the parent event's Start Date and End Date."
  if (changes.Instance_Start_Date__c) {
    await updateRecord(
      'Summit_Events__c',
      eventId,
      { Start_Date__c: changes.Instance_Start_Date__c, End_Date__c: changes.Instance_End_Date__c },
      accessToken
    );
    console.log(`🔧 Synced Summit_Events__c ${eventId} Start_Date__c/End_Date__c ahead of instance date heal.`);
  }

  await updateRecord('Summit_Events_Instance__c', instanceId, changes, accessToken);
  console.log(`🔧 Reconciled Summit_Events_Instance__c ${instanceId} — updated: ${Object.keys(changes).join(', ')}`);
}

// [Multi-Level Event Registration] Reads the "Summit Event Instances" tab —
// one row per child instance a Multi-Level event needs, keyed by the parent
// event's Name (from "Summit Event Creation"). A plain (single-instance)
// event has no rows here and keeps using checkSummitEventInstanceExists/
// createSummitEventInstance above unchanged. Same execute='yes'-only
// filtering as getSummitEventCreationRows — not Org-scoped, for the same
// reason (a check-then-create/reconcile flow behaves the same in any org).
export function getSummitEventInstanceRows(eventName: string): Record<string, any>[] {
  const allRows = readExcelData('summitEvents_test_data.xlsx', 'Summit Event Instances', false);
  return allRows.filter((row: any) => row.execute === 'yes' && row.EventName === eventName);
}

// One-call setup entry point for a Multi-Level event's children: ensures
// every instance named in the "Summit Event Instances" rows for this event
// exists and matches (creating or reconciling exactly like the single-
// instance flow, just once per row instead of once for the whole event).
// Call this INSTEAD OF checkSummitEventInstanceExists/createSummitEventInstance
// when the parent event's own row has Multi_Level_Event__c = true — see
// ensureSummitEventReady.
export async function ensureMultiLevelSummitEventInstances(eventId: string, eventName: string): Promise<string[]> {
  const rows = getSummitEventInstanceRows(eventName);
  if (rows.length === 0) {
    console.log(`⚠️ No "Summit Event Instances" rows found for Multi-Level event "${eventName}" — it will have no child instances.`);
    return [];
  }

  const ids: string[] = [];
  for (const row of rows) {
    const existing = await checkSummitEventInstanceByTitle(eventId, row.Instance_Title__c);
    if (!existing) {
      ids.push(await createSummitEventInstance(eventId, row));
    } else {
      await reconcileSummitEventInstanceFields(eventId, existing.Id, row);
      ids.push(existing.Id);
    }
  }
  return ids;
}

// The questions every guest-enabled event needs, asked of the Guest
// registrant type. Fixed/reusable across events, same as Instance_Title__c —
// duplicates across events are fine, only Event__c differs.
const GUEST_QUESTIONS: Record<string, any>[] = [
  {
    Name: 'Guest First Name',
    Question_Field_Type__c: 'Textbox',
    Question_Label__c: 'First Name',
    Registrant_Type__c: 'Guest',
    Required__c: true,
    Is_Visible__c: true,
    Map_to_Field__c: 'Registrant_First_Name__c',
  },
  {
    Name: 'Guest Last Name',
    Question_Field_Type__c: 'Textbox',
    Question_Label__c: 'Last Name',
    Registrant_Type__c: 'Guest',
    Required__c: true,
    Is_Visible__c: true,
    Map_to_Field__c: 'Registrant_Last_Name__c',
  },
  // [Summit 48.1] Relationship to registrant — Picklist question added to
  // every guest-enabled event so a guest's relationship to the registrant
  // can be captured during registration.
  {
    Name: 'Guest Relationship to Registrant',
    Question_Field_Type__c: 'Picklist',
    Question_Label__c: 'Relationship to registrant',
    Registrant_Type__c: 'Guest',
    Required__c: true,
    Is_Visible__c: true,
    Map_to_Field__c: 'Registrant_Other_Relationship__c',
    Picklist_Values__c: 'Spouse/Partner\nChild\nParent\nColleague\nFriend\nOther',
  },
  // Deliberately NOT Required__c — every other guest-enabled event's tests
  // (summit_5/summit_6, via addGuests()) never fill this and must keep
  // passing unchanged. Added so summit_11_GuestPersonAccountValidation can
  // exercise "complete guest (has email) -> gets a Person Account / incomplete
  // guest (no email) -> gets skipped" against an auto-created, self-healed
  // event instead of a hand-maintained one — see verifyGuestPersonAccountCreated,
  // which already expects this to land on Registrant_Email__c.
  {
    Name: 'Guest Email',
    Question_Field_Type__c: 'Textbox',
    Question_Label__c: 'Guest Email',
    Registrant_Type__c: 'Guest',
    Required__c: false,
    Is_Visible__c: true,
    Map_to_Field__c: 'Registrant_Email__c',
  },
];

// Existence check for one named question on a given event. Exact match on
// Name, same reasoning as checkSummitEventExists.
export async function checkSummitEventQuestionExists(
  eventId: string,
  questionName: string
): Promise<{ Id: string; Name: string } | null> {
  const accessToken = await getSFAccessToken();

  const records = await runSOQL(
    `SELECT Id, Name FROM Summit_Events_Question__c WHERE Event__c = '${eventId}'`,
    accessToken
  );
  const matched = records.find((r: any) => r.Name.toLowerCase() === questionName.toLowerCase());

  return matched ?? null;
}

export async function createSummitEventQuestion(
  eventId: string,
  question: Record<string, any>
): Promise<string> {
  if (!eventId || String(eventId).trim() === '') {
    throw new Error('createSummitEventQuestion requires the parent Summit_Events__c Id.');
  }

  const fields: Record<string, any> = { ...question, Event__c: eventId };
  const accessToken = await getSFAccessToken();
  const questionId = await createRecord('Summit_Events_Question__c', fields, accessToken);

  console.log(`✅ Created Summit_Events_Question__c "${fields.Name}" for Event ${eventId} | Id: ${questionId}`);
  return questionId;
}

// [UEP-SUMMIT-73][UEP-SUMMIT-76] Guest-specific, Required questions created for the event.
// Ensures every Guest question in GUEST_QUESTIONS exists on the given event —
// call this for any event whose Display_Guest_Registration__c is true.
// Idempotent: skips whichever ones already exist.
export async function ensureGuestQuestions(eventId: string): Promise<string[]> {
  const ids: string[] = [];

  for (const question of GUEST_QUESTIONS) {
    const existing = await checkSummitEventQuestionExists(eventId, question.Name);
    if (existing) {
      console.log(`Question "${question.Name}" already exists for Event ${eventId} — skipping.`);
      ids.push(existing.Id);
      continue;
    }
    ids.push(await createSummitEventQuestion(eventId, question));
  }

  return ids;
}

// The appointments available on the event. "Financial Aid" and "Academic
// Advisor Meeting" are the two the allEventFeatures registration scenario
// actually selects by exact visible text (appointmentCheckBox:
// 'Financial Aid|Academic Advisor Meeting' in the Summit Registration tab) —
// Title__c is the only free-text field on this object, so it's set to the
// literal checkbox text the UI selector matches on. "Appointment 1" (Faculty
// Visit) is a 3rd option added as available inventory only, matching the
// user's AT-0000 reference record — nothing in the registration/selection
// code references it, so it doesn't change what any test actually picks.
const EVENT_APPOINTMENTS: Record<string, any>[] = [
  {
    Title__c: 'Financial Aid',
    Appointment_Category__c: 'Financial Aid Visit',
    Appointment_Type__c: 'Financial Aid Counselor',
    Appointment_Type_Status__c: 'Active',
    Sort_Order__c: 99,
  },
  {
    Title__c: 'Academic Advisor Meeting',
    Appointment_Type_Status__c: 'Active',
    Sort_Order__c: 99,
  },
  {
    Title__c: 'Appointment 1',
    Appointment_Category__c: 'Faculty Visit',
    Appointment_Type_Status__c: 'Active',
    Sort_Order__c: 99,
    zBU_Start_Time__c: '11:00:00.000Z',
    zBU_End_Time__c: '16:00:00.000Z',
  },
];

// Existence check for one named appointment on a given event. Note this
// object's parent-event lookup is Summit_Events__c, NOT Event__c — different
// from Summit_Events_Instance__c and Summit_Events_Question__c.
export async function checkSummitEventAppointmentExists(
  eventId: string,
  title: string
): Promise<{ Id: string; Title__c: string } | null> {
  const accessToken = await getSFAccessToken();

  const records = await runSOQL(
    `SELECT Id, Title__c FROM Summit_Events_Appointment_Type__c WHERE Summit_Events__c = '${eventId}'`,
    accessToken
  );
  const matched = records.find((r: any) => r.Title__c?.toLowerCase() === title.toLowerCase());

  return matched ?? null;
}

export async function createSummitEventAppointment(
  eventId: string,
  appointment: Record<string, any>
): Promise<string> {
  if (!eventId || String(eventId).trim() === '') {
    throw new Error('createSummitEventAppointment requires the parent Summit_Events__c Id.');
  }

  const fields: Record<string, any> = { ...appointment, Summit_Events__c: eventId };
  const accessToken = await getSFAccessToken();
  const appointmentId = await createRecord('Summit_Events_Appointment_Type__c', fields, accessToken);

  console.log(`✅ Created Summit_Events_Appointment_Type__c "${fields.Title__c}" for Event ${eventId} | Id: ${appointmentId}`);
  return appointmentId;
}

// Ensures both appointments (Financial Aid, Academic Advisor Meeting) exist on
// the given event. Idempotent: skips whichever already exists by Title__c.
export async function ensureEventAppointments(eventId: string): Promise<string[]> {
  const ids: string[] = [];

  for (const appointment of EVENT_APPOINTMENTS) {
    const existing = await checkSummitEventAppointmentExists(eventId, appointment.Title__c);
    if (existing) {
      console.log(`Appointment "${appointment.Title__c}" already exists for Event ${eventId} — skipping.`);
      ids.push(existing.Id);
      continue;
    }
    ids.push(await createSummitEventAppointment(eventId, appointment));
  }

  return ids;
}

// Fixtures for SESS-002..012 (Sessions feature), one Summit_Events_Appointment_Type__c
// per dimension under test, built from a live-exploration pass against the
// "Sessions Event Automation" event (2026-11-11): Required_Appointment__c +
// Chosen_State__c='Added and Required' renders pre-checked/non-removable with
// a "Required" badge; Locked__c renders non-interactive with a "Locked"
// badge; zBU_Speaker__c is accepted by the object but confirmed NOT rendered
// anywhere on this step (see SESS-012's skip reason).
//
// Capacity semantics (re-derived live 2026-11-17 after SESS-010's original
// "confirmed bug" turned out to be a false premise — see that test's own
// comment): Appointment_Type_Current_Capacity__c is NEVER read by the public
// Sessions step and never updated by a real registration — it is dead,
// decoy-shaped config. The "N spots left" text is driven entirely by
// zBU_Appointment_type_Capacity__c minus a real-time count of
// Summit_Events_Appointments__c junction rows for that Session whose PARENT
// Summit_Events_Registration__c.Status__c = 'Registered' (confirmed by
// driving real registrations to genuine capacity and watching the count
// decrement correctly, then seeing "At Capacity" / aria-disabled render once
// truly full). Abandoned ("Started") registrations still create a junction
// row the moment the checkbox is ticked, but don't count toward capacity —
// only the parent's Status__c matters. zBU_Appointment_type_Capacity__c=0
// (e.g. "Full Session" below) is simply the trivial case of this same
// formula (0 minus anything non-negative floors at "At Capacity").
// "Cutoff Passed Session" below is deliberately excluded from the public
// Sessions list once created (its Date_Available_End__c is always in the
// past relative to any future run, so it never needs reconciling).
const SESSION_TEST_FIXTURES: Record<string, any>[] = [
  // [SESS-004] Start_Date__c/End_Date__c are declared explicitly (not left
  // undefined) now that these two fields are in SESSION_FIXTURE_
  // RECONCILABLE_FIELDS (added for the SESS-006 overlap-pair fixtures
  // below) — sessionFixtureFieldMatches treats an undefined "expected"
  // value as "should be blank", so leaving these two out here would make
  // every reconciliation run silently wipe the date back to null, which is
  // exactly what broke SESS-004's day-grouping test (confirmed live
  // 2026-11-12) until this was caught.
  { Title__c: 'Baseline Session', Appointment_Type_Status__c: 'Active', Sort_Order__c: 1, Start_Date__c: '2026-11-27', End_Date__c: '2026-11-27' },
  { Title__c: 'Required Session', Appointment_Type_Status__c: 'Active', Sort_Order__c: 2, Required_Appointment__c: true, Chosen_State__c: 'Added and Required' },
  { Title__c: 'Locked Session', Appointment_Type_Status__c: 'Active', Sort_Order__c: 3, Locked__c: true },
  { Title__c: 'Full Session', Appointment_Type_Status__c: 'Active', Sort_Order__c: 4, zBU_Appointment_type_Capacity__c: 0, Appointment_Type_Current_Capacity__c: 0 },
  { Title__c: 'Speaker Session', Appointment_Type_Status__c: 'Active', Sort_Order__c: 5, zBU_Speaker__c: 'Dr. Jane Smith', Start_Date__c: '2026-12-01', End_Date__c: '2026-12-01' },
  // [SESS-006] Overlap pair — confirmed live 2026-11-12 that
  // Prevent_Session_Time_Overlaps__c is already true on this event (see
  // ensureSessionsEventToggles below). Same day as "Baseline Session"
  // (2026-11-27) so both land in that same day-group; their time windows
  // overlap by 30 minutes (10:00-11:00 vs 10:30-11:30).
  { Title__c: 'Overlap Session A', Appointment_Type_Status__c: 'Active', Sort_Order__c: 7, Start_Date__c: '2026-11-27', End_Date__c: '2026-11-27', zBU_Start_Time__c: '10:00:00.000Z', zBU_End_Time__c: '11:00:00.000Z' },
  { Title__c: 'Overlap Session B', Appointment_Type_Status__c: 'Active', Sort_Order__c: 8, Start_Date__c: '2026-11-27', End_Date__c: '2026-11-27', zBU_Start_Time__c: '10:30:00.000Z', zBU_End_Time__c: '11:30:00.000Z' },
  // [SESS-010] RETRACTED bug fixture (was "confirmed" 2026-11-12, retracted
  // 2026-11-17 after live manual testing). The original claim manipulated
  // Appointment_Type_Current_Capacity__c to simulate "fully booked" — that
  // field turned out to be completely inert (see the capacity-semantics
  // note above), so every one of those earlier trials actually had ZERO real
  // registrations against the session and was just showing the untouched
  // max capacity, not ignoring a full session. Capacity deliberately kept
  // small (2, not 5) so SESS-010's real test can afford to drive genuine
  // registrations all the way to capacity on every run without being slow —
  // see that test for the real validation (fill to capacity with real
  // registrations, then confirm the next one is blocked).
  { Title__c: 'Limited Session', Appointment_Type_Status__c: 'Active', Sort_Order__c: 9, zBU_Appointment_type_Capacity__c: 2 },
];

// Ensures the SESSION_TEST_FIXTURES set exists on the given event, plus one
// "Cutoff Passed Session" whose Date_Available_Start__c/End__c sit 30/1 days
// before whenever this function first creates it (always in the past for
// every subsequent run, by construction). Idempotent: skips whichever
// already exists by Title__c, same pattern as ensureEventAppointments.
// Fields whose live value is diffed against each fixture's own expected
// value on every call — NOT just create-if-missing — so a record manually
// tweaked while exploring a new SESS-0xx dimension (e.g. probing what
// capacity value actually triggers "At Capacity") can't silently keep that
// drifted value forever. Learned the hard way: an earlier capacity-semantics
// experiment left "Full Session" at capacity=5/current=5 (not actually at
// capacity), and because this function originally only created missing
// records, every later run kept reusing that stale, not-full record —
// invalidating a "confirmed live" bug claim for SESS-009 that turned out to
// just be clicking a normal, open session.
const SESSION_FIXTURE_RECONCILABLE_FIELDS = [
  'Required_Appointment__c', 'Chosen_State__c', 'Locked__c',
  'zBU_Appointment_type_Capacity__c', 'Appointment_Type_Current_Capacity__c',
  'zBU_Speaker__c', 'Appointment_Type_Status__c',
  'Start_Date__c', 'End_Date__c', 'zBU_Start_Time__c', 'zBU_End_Time__c',
] as const;

function sessionFixtureFieldMatches(field: string, expected: any, live: any): boolean {
  if (field === 'Required_Appointment__c' || field === 'Locked__c') {
    return Boolean(expected) === Boolean(live);
  }
  if (field === 'zBU_Appointment_type_Capacity__c' || field === 'Appointment_Type_Current_Capacity__c') {
    // Fixtures that don't set a capacity field at all (Baseline/Required/
    // Locked/Speaker) expect it blank — Salesforce returns null either way,
    // so undefined-expected and null-live count as a match.
    if (expected === undefined) return live === null || live === undefined;
    return Number(expected) === Number(live);
  }
  return String(expected ?? '').trim() === String(live ?? '').trim();
}

export async function ensureSessionsEventFixtures(eventId: string): Promise<string[]> {
  const ids: string[] = [];
  const accessToken = await getSFAccessToken();

  const existing = await runSOQL(
    `SELECT Id, Title__c, ${SESSION_FIXTURE_RECONCILABLE_FIELDS.join(', ')}
     FROM Summit_Events_Appointment_Type__c WHERE Summit_Events__c = '${eventId}'`,
    accessToken
  );
  const existingByTitle = new Map(existing.map((r: any) => [r.Title__c, r]));

  const cutoffFixture = {
    Title__c: 'Cutoff Passed Session',
    Appointment_Type_Status__c: 'Active',
    Sort_Order__c: 6,
    Date_Available_Start__c: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    Date_Available_End__c: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
  };

  for (const fixture of [...SESSION_TEST_FIXTURES, cutoffFixture]) {
    const liveRecord: any = existingByTitle.get(fixture.Title__c);

    if (!liveRecord) {
      const id = await createRecord('Summit_Events_Appointment_Type__c', { ...fixture, Summit_Events__c: eventId }, accessToken);
      console.log(`✅ Created Session fixture "${fixture.Title__c}" for Event ${eventId} | Id: ${id}`);
      ids.push(id);
      continue;
    }

    ids.push(liveRecord.Id);
    const changes: Record<string, any> = {};
    for (const field of SESSION_FIXTURE_RECONCILABLE_FIELDS) {
      if (!sessionFixtureFieldMatches(field, (fixture as any)[field], liveRecord[field])) {
        changes[field] = (fixture as any)[field] ?? null;
      }
    }

    if (Object.keys(changes).length === 0) {
      console.log(`Session fixture "${fixture.Title__c}" already matches expected fields — skipping.`);
      continue;
    }

    assertSelfHealAllowed(`reconcile Session fixture "${fixture.Title__c}" (${liveRecord.Id})`);
    await updateRecord('Summit_Events_Appointment_Type__c', liveRecord.Id, changes, accessToken);
    console.log(`🔧 Reconciled Session fixture "${fixture.Title__c}" (${liveRecord.Id}) — updated: ${Object.keys(changes).join(', ')}`);
  }

  return ids;
}

// Event-level Sessions config these tests depend on (SESS-006/SESS-010) —
// confirmed live 2026-11-12: Prevent_Session_Time_Overlaps__c was already
// true on "Sessions Event Automation", but Show_Spots_Remaining__c was
// false (which is exactly why no live count ever rendered during this
// suite's original SESS-010 exploration — it wasn't a missing field, it was
// an off toggle). Reconciling (not just create-if-missing) keeps both from
// silently drifting back off.
export async function ensureSessionsEventToggles(eventId: string): Promise<void> {
  const accessToken = await getSFAccessToken();
  const events = await runSOQL(
    `SELECT Prevent_Session_Time_Overlaps__c, Show_Spots_Remaining__c, Spots_Remaining_Threshold__c FROM Summit_Events__c WHERE Id = '${eventId}'`,
    accessToken
  );
  const live = events[0];
  const expected: Record<string, boolean | number> = { Prevent_Session_Time_Overlaps__c: true, Show_Spots_Remaining__c: true, Spots_Remaining_Threshold__c: 5 };
  const changes: Record<string, any> = {};
  for (const [field, value] of Object.entries(expected)) {
    const matches = typeof value === 'boolean'
      ? Boolean(live?.[field]) === value
      : Number(live?.[field]) === value;
    if (!matches) changes[field] = value;
  }
  if (Object.keys(changes).length === 0) {
    console.log('Sessions event toggles already match expected values — skipping.');
    return;
  }
  assertSelfHealAllowed(`reconcile Sessions event toggles (${eventId})`);
  await updateRecord('Summit_Events__c', eventId, changes, accessToken);
  console.log(`🔧 Reconciled Sessions event toggles (${eventId}) — updated: ${Object.keys(changes).join(', ')}`);
}

// One-call setup entry point for a spec file: given the EventName a
// registration row references, makes sure that event + at least one Active
// instance exist in the backend and match what the "Summit Event Creation"
// row expects — creating them from that row if they don't exist yet, or
// reconciling (diffing + PATCHing drifted fields, self-healing stale dates)
// if they already do — and, only when that row's Display_Guest_Registration__c
// is true, its Guest questions too. Every step underneath is
// check-then-create-or-reconcile, so this is safe to call on every run: a
// no-op once the event already matches, real setup/healing otherwise.
// Reconciliation writes are gated by SELF_HEAL_ENVS — see
// assertSelfHealAllowed. Call this before navigating to the events page, so a
// freshly-created or freshly-healed event is already there when the page loads.
export async function ensureSummitEventReady(eventName: string | undefined): Promise<string | null> {
  if (!eventName || String(eventName).trim() === '') {
    console.log('ensureSummitEventReady called without an eventName — skipping backend setup.');
    return null;
  }

  const rows = getSummitEventCreationRows();
  const row = rows.find((r: any) => r.Name === eventName);

  if (!row) {
    console.log(`No "Summit Event Creation" row found for "${eventName}" — skipping backend setup.`);
    return null;
  }

  let event = await checkSummitEventExists(row.Name);
  const eventExisted = event !== null;
  if (!event) {
    const eventId = await createSummitEvent(row);
    event = { Id: eventId, Name: row.Name };
  }

  // Heal the instance (and, transitively, the parent event's Start_Date__c/
  // End_Date__c — see reconcileSummitEventInstanceFields) BEFORE reconciling
  // the event's other fields below. Salesforce re-validates the whole
  // Summit_Events__c record on every PATCH, so a stale Start_Date__c left
  // over from a previous run rejects that field reconciliation with
  // "Event Start Date cannot be prior to Today" even though it never
  // touches the date fields itself.
  const isMultiLevel = String(row.Multi_Level_Event__c).toUpperCase() === 'TRUE';
  if (isMultiLevel) {
    // row.Name (the Excel key), NOT event.Name — once the event already
    // exists, event.Name is whatever checkSummitEventExists found live,
    // which for a Multi-Level event is the SF-auto-prefixed "FY27 | <Name>"
    // (see checkSummitEventExists' comment), not the plain key
    // getSummitEventInstanceRows looks rows up by.
    await ensureMultiLevelSummitEventInstances(event.Id, row.Name);
  } else {
    const existingInstance = await checkSummitEventInstanceExists(event.Id);
    if (!existingInstance) {
      await createSummitEventInstance(event.Id, row);
    } else {
      await reconcileSummitEventInstanceFields(event.Id, existingInstance.Id, row);
    }
  }

  if (eventExisted) {
    await reconcileSummitEventFields(event, row);
  }

  if (String(row.Display_Guest_Registration__c).toUpperCase() === 'TRUE') {
    await ensureGuestQuestions(event.Id);
  }

  return event.Id;
}
