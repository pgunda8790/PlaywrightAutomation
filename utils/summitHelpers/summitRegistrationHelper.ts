import { expect, Page } from "@playwright/test";
import { getSFAccessToken } from "../sfJwtAuth";
import { runSOQL, updateRecord, deleteRecord, executeAnonymousApex, ensureTraceFlagForCurrentUser, getLatestApexDebugLine } from "../apiHelper";
import { readExcelData } from "../excelReader";
import { summitEventSF } from "../../pages/summitEvents/summitEventPage";
import { summitRegistrationPage } from "../../pages/summitEvents/summitRegistrationPage";

// Reads the "Summit Registration" tab, filtered on execute='yes' only — no Org
// dependency. The backend event-setup flow (summitEventSetupHelper.ts) now
// ensures the events these rows reference exist in whatever org TARGET_ENV
// points at, so registration rows aren't tied to one specific org either.
export function getSummitRegistrationRows() {
  const allRows = readExcelData('summitEvents_test_data.xlsx', 'Summit Registration', false);
  return allRows.filter((row: any) => row.execute === 'yes');
}

// Matches a live Summit_Events__c row against an expected scenario name
// (e.g. "Free Event Automation"). Prefers Event_Name__c — a clean, stable
// custom field that mirrors the Excel row's own Name and, confirmed live
// 2026-11-04, is never touched by Salesforce's automatic Name mangling.
// Name itself gets a "FY27 | " prefix on every event, and on at least some
// events ALSO an additional "| <team>" suffix appended after that (e.g.
// "FY27 | Free Event Automation | Alumni Relations"). The every call site
// used to match only against Name via `liveName.endsWith('| ' + target)`,
// which assumes nothing is ever appended AFTER the expected name — true for
// the prefix-only case, false once a suffix is added too. That gap let an
// existence check legitimately fail to find an already-existing event with a
// suffixed live Name, so ensureSummitEventReady created a brand-new
// DUPLICATE event instead of reusing the real one — confirmed live: exactly
// this happened to "Free Event Automation" (two separate Summit_Events__c
// records both ended up named "FY27 | Free Event Automation | Alumni
// Relations" — one the real long-standing fixture, one an accidental
// duplicate this automation created and then kept self-healing all day,
// while the real one — and the public site — sat untouched). Falls back to
// the old Name-based match for the handful of non-automation records that
// have no Event_Name__c at all.
export function matchSummitEventByName<T extends { Name: string; Event_Name__c?: string }>(
  events: T[],
  targetName: string
): T | undefined {
  const target = targetName.toLowerCase();

  const byEventName = events.find((r) => r.Event_Name__c?.toLowerCase() === target);
  if (byEventName) return byEventName;

  return events.find((r) => {
    const liveName = r.Name.toLowerCase();
    return liveName === target || liveName.endsWith(`| ${target}`);
  });
}

// yyyyMMdd_HHmmss — shared by makeUniqueEmail/makeUniqueName so every
// execution mints a brand-new value — no counter file to keep in sync
// between local and CI/CD, and nothing that can collide on rerun/retry.
function makeRunStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export function makeUniqueEmail(baseEmail: string): string {
  const [localPart, domain] = baseEmail.trim().split('@');
  return `${localPart}_${makeRunStamp()}@${domain}`;
}

// For a guest identified by name only (no email to key off of — e.g. an
// intentionally-incomplete guest in a Person-Account-skip scenario), a
// static name can't tell a fresh "correctly not created" result apart from
// a stale record left over from an earlier run of the same name. Stamping
// the name the same way makeUniqueEmail stamps an email gives each run its
// own identifiable record.
export function makeUniqueName(baseName: string): string {
  return `${baseName.trim()}_${makeRunStamp()}`;
}

const POLL_INTERVAL_MS = 15_000;
// 4 x 15s = 60s total. Live runs on 2026-09-10 observed the actual
// Contact__c/Person Account linkage delay growing from ~127s to ~261s across
// two consecutive runs — this timeout does NOT reliably cover that; lowered
// back to 60s and left as a known gap per user decision (see
// summit_personaccount_propagation_delay memory) rather than chasing it
// further with an ever-larger client-side wait.
const MAX_ATTEMPTS = 4;
const MONTH_ABBREVIATIONS = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const MONTH_NAMES = ['JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE','JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'];
const MAX_CALENDAR_CLICKS = 24;

// Pages the events calendar forward/back using the "Previous month"/"Next month"
// arrows until the displayed month/year heading matches the target event date.
async function navigateCalendarToMonth(page: Page, register: summitRegistrationPage, targetMonthIndex: number, targetYear: number) {
  for (let i = 0; i < MAX_CALENDAR_CLICKS; i++) {
    const headingText = (await register.monthYearHeading.innerText()).trim().toUpperCase();
    const [monthName, yearStr] = headingText.split(' ');
    const currentMonthIndex = MONTH_NAMES.indexOf(monthName);
    const currentYear = parseInt(yearStr, 10);

    if (currentMonthIndex === -1 || Number.isNaN(currentYear)) {
      throw new Error(`❌ Could not parse calendar heading: "${headingText}"`);
    }

    if (currentMonthIndex === targetMonthIndex && currentYear === targetYear) {
      console.log(`✅ Calendar navigated to ${MONTH_NAMES[targetMonthIndex]} ${targetYear}`);
      return;
    }

    const currentTotal = currentYear * 12 + currentMonthIndex;
    const targetTotal = targetYear * 12 + targetMonthIndex;

    if (currentTotal < targetTotal) {
      await register.nextMonthButton.click();
    } else {
      await register.previousMonthButton.click();
    }
    await page.waitForTimeout(1000);
  }

  throw new Error(`❌ Could not navigate calendar to ${MONTH_NAMES[targetMonthIndex]} ${targetYear} after ${MAX_CALENDAR_CLICKS} attempts`);
}

// Run BEFORE clicking "Register" on the event card
export async function verifyEventAvailabilityAndDate(page: Page, register: summitRegistrationPage, registerData: any) {
  if (!registerData?.EventName) {
    throw new Error('verifyEventAvailabilityAndDate called without registerData.EventName');
  }

  const accessToken = await getSFAccessToken();

  // 1. Event must exist in Salesforce — matched via matchSummitEventByName
  // (see its own comment for why this isn't a plain Name match).
  const events = await runSOQL(`SELECT Id, Name, Event_Name__c FROM Summit_Events__c`, accessToken);
  const matchedEvent = matchSummitEventByName(events, registerData.EventName);

  if (!matchedEvent) {
    throw new Error(`❌ Event "${registerData.EventName}" is not available — no matching event found in Salesforce`);
  }

  // 2. Event must have an active instance
  const instances = await runSOQL(
    `SELECT Id, Active_Status__c, Instance_Start_Date__c
     FROM Summit_Events_Instance__c
     WHERE Event__c = '${matchedEvent.Id}'
     ORDER BY Instance_Start_Date__c DESC
     LIMIT 1`,
    accessToken
  );

  if (instances.length === 0 || instances[0].Active_Status__c !== 'Active') {
    throw new Error(`❌ Event "${matchedEvent.Name}" is not available — no active instance found in Salesforce`);
  }

  const instance = instances[0];
  const todayStr = new Date().toISOString().slice(0, 10);

  // 3. Instance start date must not already be in the past
  if (instance.Instance_Start_Date__c < todayStr) {
    throw new Error(
      `❌ Event "${matchedEvent.Name}" start date (${instance.Instance_Start_Date__c}) is before the current date (${todayStr}) — event date needs adjustment in Salesforce`
    );
  }

  // 4. Page the calendar to the event's actual month/year — the events list only
  // shows whichever month is currently displayed, so a future-dated event won't
  // appear until we've paged forward (or back) to match its start date.
  const [targetYearStr, targetMonthStr] = instance.Instance_Start_Date__c.split('-');
  await navigateCalendarToMonth(page, register, parseInt(targetMonthStr, 10) - 1, parseInt(targetYearStr, 10));

  // 5. UI-displayed date must match the Salesforce instance start date
  const uiMonthText = (await register.eventMonth.innerText()).trim().toUpperCase();
  const uiDayText = (await register.eventDate.innerText()).trim();
  const uiYearText = (await register.eventYear.innerText()).trim();

  const monthIndex = MONTH_ABBREVIATIONS.indexOf(uiMonthText);
  if (monthIndex === -1) {
    throw new Error(`❌ Could not parse UI event month text: "${uiMonthText}"`);
  }

  const uiDateStr = `${uiYearText}-${String(monthIndex + 1).padStart(2, '0')}-${uiDayText.padStart(2, '0')}`;

  if (uiDateStr !== instance.Instance_Start_Date__c) {
    throw new Error(
      `❌ Event date mismatch — Salesforce shows "${instance.Instance_Start_Date__c}" but UI displays "${uiDateStr}" (${uiMonthText} ${uiDayText}, ${uiYearText})`
    );
  }

  console.log(`✅ Event "${matchedEvent.Name}" is available and UI date matches Salesforce: ${instance.Instance_Start_Date__c}`);
}

// Run AFTER verifyEventAvailabilityAndDate, in place of the old single
// register.registerButton.click(). As of the 2026-09 /s/eventshome redesign,
// clicking straight into the registration form from the events list card no
// longer works — the card's CTA now reads "More Info" and only opens a
// per-instance detail page (/engage/events/detail), which has its own
// separate "Register" button that's what actually opens the registration
// form (/engage/events/register, where firstName/lastName/email live).
// [DETAIL-001..005] Navigates to the standalone Event Details page
// (/engage/events/detail) and stops there — reuses openRegistrationForm's own
// same robust wait (URL change + poll for exactly 1 Register button mounted)
// without going on to click Register into the registration wizard.
export async function openEventDetailsPage(page: Page, register: summitRegistrationPage) {
  await register.moreInfoLink.click();
  await page.waitForURL('**/engage/events/detail**');
  await expect(async () => {
    const count = await register.detailPageRegisterButton.count();
    if (count !== 1) {
      throw new Error(`Expected exactly 1 Register button on the detail page, found ${count} — still mid-transition from the events list`);
    }
  }).toPass({ timeout: 15000, intervals: [500] });
}

export async function openRegistrationForm(page: Page, register: summitRegistrationPage) {
  await register.moreInfoLink.click();
  // The More Info -> detail page transition is a client-side SPA route
  // change, not a full page load — 'domcontentloaded' already fired once for
  // the initial page and never fires again here, so waiting on it is a
  // no-op. Without a real wait for the URL to actually change, the next line
  // can query detailPageRegisterButton (unscoped, page-wide "Register" text)
  // while the events LIST is still showing — its own "Register"-labeled
  // cards then match instead of the single detail-page button, causing an
  // intermittent strict-mode "resolved to N elements" violation.
  await page.waitForURL('**/engage/events/detail**');
  // waitForURL alone isn't enough — Salesforce updates the address bar via
  // pushState the instant the link is clicked, before the old events-LIST
  // page is actually torn down and the real single-event detail page mounts.
  // So even after the URL matches, the stale list (with its own per-event
  // "Register" links) can still be on screen for a beat, and
  // detailPageRegisterButton (unscoped page-wide "Register" text) matches
  // all of them — a strict-mode violation, just one URL-matching didn't
  // guard against. Poll until exactly one "Register" link exists (the old
  // list's has fully detached and the detail page's own button has mounted)
  // before clicking it.
  await expect(async () => {
    const count = await register.detailPageRegisterButton.count();
    if (count !== 1) {
      throw new Error(`Expected exactly 1 Register button on the detail page, found ${count} — still mid-transition from the events list`);
    }
  }).toPass({ timeout: 15000, intervals: [500] });
  await register.detailPageRegisterButton.click();
  await page.waitForLoadState('domcontentloaded');
}

// Run right after filling firstName/lastName/email, before any event-type-
// specific step (Donation/Guests/Appointments/Payment/...). As of the 2026-10
// wizard redesign, "Your Information" silently refuses to advance without a
// phone number — no visible error, clicking Next just re-saves the same step
// forever. This part is universal (every event type requires it), so it's
// handled here once rather than in each spec.
//
// Deliberately does NOT also try to click past the new standalone "Tickets"
// step — confirmed live that where Tickets falls varies by event type (right
// after "Your Information" for a plain event, but after "Guests" for a
// guest-enabled event, confirmed live on "Guest Event Automation" 2026-10-09).
// Use passTicketsStep() once "Tickets" is actually the active step for a
// given spec's flow.
export async function completeYourInformationStep(register: summitRegistrationPage, registerData: any) {
  // Confirmed live 2026-10-14 on "Paid Event and Donation_Automation": not
  // every event's "Your Information" step collects a phone number — probe
  // before filling instead of an unbounded fill() that hangs when it's absent.
  const phoneVisible = await register.phone.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
  if (phoneVisible) {
    await register.phone.fill(String(registerData.Phone));
  }
  await register.nextButton.click();
  await register.yourInformationStepActive.waitFor({ state: 'hidden', timeout: 15000 });
}

// Click through the standalone "Tickets" step (2026-10 wizard redesign) —
// it has nothing to fill, just an informational "no charge"/ticket-count
// message and a "Next" button. Call this once "Tickets" is confirmed to be
// the active step in a given spec's flow; its position isn't fixed (see
// completeYourInformationStep above), so don't call this blindly right after
// that function for every event type.
export async function passTicketsStep(register: summitRegistrationPage) {
  await register.ticketsStepActive.waitFor({ state: 'visible', timeout: 15000 });
  await register.nextButton.click();
  await register.ticketsStepActive.waitFor({ state: 'hidden', timeout: 15000 });
}

// Run BEFORE filling out the registration form — reusing a static test email across
// runs otherwise trips "It appears you've already registered for this event" once a
// prior run's registration is left in "Registered" status.
export async function cancelExistingRegistrationIfPresent(registerData: any) {
  const email = registerData.Email.trim().toLowerCase();
  const accessToken = await getSFAccessToken();

  const existing = await runSOQL(
    `SELECT Id, Event_Name__c
     FROM Summit_Events_Registration__c
     WHERE Registrant_Email__c = '${email}'
       AND Status__c = 'Registered'
     ORDER BY CreatedDate DESC
     LIMIT 1`,
    accessToken
  );

  if (existing.length === 0) {
    console.log(`ℹ️ No pre-existing "Registered" record for ${email} — nothing to clean up`);
    return;
  }

  const registration = existing[0];
  await updateRecord('Summit_Events_Registration__c', registration.Id, { Status__c: 'Cancelled' }, accessToken);
  console.log(`✅ Cancelled pre-existing registration ${registration.Id} for ${email} | Event: ${registration.Event_Name__c}`);
}

// Run BEFORE (to start from a clean slate) and AFTER (to not permanently
// exhaust a capacity-limited fixture) a test that drives real registrations
// against a specific, capacity-constrained Session — e.g. SESS-010's
// "Limited Session". Generated_Requested_Appointments__c can't be filtered
// in a SOQL WHERE clause (it's a long text area), so this fetches the
// event's registrations and filters client-side, same pattern used to
// investigate this live 2026-11-17.
export async function cancelAllRegistrationsForSession(eventName: string, sessionTitle: string) {
  const accessToken = await getSFAccessToken();

  const allRows = await runSOQL(
    `SELECT Id, Status__c, Generated_Requested_Appointments__c
     FROM Summit_Events_Registration__c
     WHERE Event_Name__c = '${eventName}' AND Status__c = 'Registered'`,
    accessToken
  );
  const matching = allRows.filter((r: any) => (r.Generated_Requested_Appointments__c || '').includes(sessionTitle));

  if (matching.length === 0) {
    console.log(`ℹ️ No "Registered" rows for "${eventName}" reference "${sessionTitle}" — nothing to clean up`);
    return;
  }

  for (const row of matching) {
    await updateRecord('Summit_Events_Registration__c', row.Id, { Status__c: 'Cancelled' }, accessToken);
  }
  console.log(`✅ Cancelled ${matching.length} "Registered" row(s) referencing "${sessionTitle}" on "${eventName}"`);
}

// Run right after clicking "Next" past the last registration step. If the "already
// registered" banner shows up (a prior run's record wasn't cleaned up in time), cancel
// it via the API, wait for Salesforce to catch up, and resubmit once before failing.
export async function handleAlreadyRegisteredError(page: Page, register: summitRegistrationPage, registerData: any) {
  const alreadyRegistered = await register.registrationExsistsError.isVisible().catch(() => false);

  if (!alreadyRegistered) {
    return;
  }

  console.log('Applicant already registered');

  await cancelExistingRegistrationIfPresent(registerData);
  console.log('Registration status is successfully updated');

  await page.waitForTimeout(5000);
  await register.nextButton.click();

  await expect(
    register.registrationExsistsError,
    'Registrant still shows as already registered after cleanup and retry'
  ).not.toBeVisible();
}

export async function verifyRegistration(registerData: any) {
  if (!registerData?.Email || !registerData?.FirstName || !registerData?.LastName || !registerData?.EventName) {
    console.error("verifyRegistration called with incomplete data:", registerData);
    return false;
  }

  const email     = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();
  const lastName  = registerData.LastName.trim();
  const eventName = registerData.EventName.trim();

  // ORDER BY CreatedDate DESC: a second registration for the same email (e.g.
  // a fuzzy-name repeat registration test) can leave more than one
  // Status__c = 'Registered' row behind — without an explicit order, SOQL's
  // default row order isn't guaranteed to be the most recent one, so an
  // unordered query can validate against a stale record. Matches the same
  // ORDER BY already used for this exact reason in
  // verifyPersonAccountCreatedOrTagged's own registration lookup.
  const query = `
    SELECT Status__c, Registrant_Email__c, Registrant_First_Name__c, Registrant_Last_Name__c, Event_Name__c
  FROM Summit_Events_Registration__c
  WHERE Registrant_Email__c = '${email}' AND Status__c = 'Registered'
  ORDER BY CreatedDate DESC
  `;

  const accessToken = await getSFAccessToken();

  let result: any[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    result = await runSOQL(query, accessToken);

    if (result.length > 0) {
      console.log("Registered Record Found");
      break;
    }

    if (attempt < MAX_ATTEMPTS) {
      await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
    }
  }

  if (result.length === 0) {
    console.error(`No registration found after ${(MAX_ATTEMPTS * POLL_INTERVAL_MS) / 1000}s`);
    return false;
  }

  const record = result[0];

  // Check each field individually and log exactly what doesn't match.
  // eventName uses the same "contains" semantics as verifyEventAvailabilityAndDate
  // (registerData.EventName is a keyword, e.g. "Free Event", while the real
  // Summit_Events__c.Name / Event_Name__c can be a longer variant like "Free Event Automation").
  const checks = {
    status:    { pass: record.Status__c === 'Registered',                                    expected: 'Registered',  received: record.Status__c },
    email:     { pass: record.Registrant_Email__c?.toLowerCase().trim() === email,           expected: email,         received: record.Registrant_Email__c },
    firstName: { pass: record.Registrant_First_Name__c?.trim() === firstName,               expected: firstName,     received: record.Registrant_First_Name__c },
    lastName:  { pass: record.Registrant_Last_Name__c?.trim() === lastName,                 expected: lastName,      received: record.Registrant_Last_Name__c },
    eventName: { pass: !!record.Event_Name__c?.toLowerCase().includes(eventName.toLowerCase()), expected: `contains "${eventName}"`, received: record.Event_Name__c },
  };

  const failed = Object.entries(checks).filter(([_, v]) => !v.pass);

  if (failed.length > 0) {
    console.error("Registration validation failed. Mismatched fields:");
    for (const [field, { expected, received }] of failed) {
      console.error(`  ${field}: expected "${expected}" | received "${received}"`);
    }
    return false;
  }

  console.log(`Verified: ${record.Registrant_First_Name__c} ${record.Registrant_Last_Name__c} | ${record.Event_Name__c}`);
  return true;
}

// Confirms the Sessions a registrant selected during registration actually
// got recorded on their Summit_Events_Registration__c record. Confirmed live
// 2026-11-11: selected Session titles land in Generated_Requested_Appointments__c
// as an HTML-ish fragment (e.g. "<b>Baseline Session</b><br/><br/><b>Required
// Session</b>"), one <b>Title</b> per selected session — so this checks each
// expected title appears as a substring rather than parsing it as real HTML.
export async function verifySessionsRecordedOnRegistration(registerData: any, expectedTitles: string[]): Promise<boolean> {
  const email = registerData.Email.trim().toLowerCase();
  const accessToken = await getSFAccessToken();

  const query = `
    SELECT Generated_Requested_Appointments__c, Total_Appointments__c
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}' AND Status__c = 'Registered'
    ORDER BY CreatedDate DESC
    LIMIT 1
  `;

  let result: any[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    result = await runSOQL(query, accessToken);
    if (result.length > 0 && result[0].Generated_Requested_Appointments__c) break;
    if (attempt < MAX_ATTEMPTS) await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
  }

  if (result.length === 0) {
    console.error(`❌ No Registered record found for ${email} to check Sessions against`);
    return false;
  }

  const recorded = result[0].Generated_Requested_Appointments__c ?? '';
  const missing = expectedTitles.filter(title => !recorded.includes(title));

  if (missing.length > 0) {
    console.error(`❌ Generated_Requested_Appointments__c missing expected Session(s) ${JSON.stringify(missing)}. Actual value: "${recorded}"`);
    return false;
  }

  return true;
}

// [SESS-008 / UEP-1504] Experience_Registration_Link__c holds a full HTML
// anchor (confirmed live 2026-11-12: `<a href="...">View My Registration</a>`),
// not a bare URL — this extracts the href so a test can page.goto() it
// directly. Polls the same way verifySessionsRecordedOnRegistration does,
// since this field (like Generated_Requested_Appointments__c) isn't
// guaranteed to be populated the instant the registration record is created.
export async function getExperienceRegistrationLink(registerData: any): Promise<string | null> {
  const email = registerData.Email.trim().toLowerCase();
  const accessToken = await getSFAccessToken();

  const query = `
    SELECT Experience_Registration_Link__c
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}' AND Status__c = 'Registered'
    ORDER BY CreatedDate DESC
    LIMIT 1
  `;

  let result: any[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    result = await runSOQL(query, accessToken);
    if (result.length > 0 && result[0].Experience_Registration_Link__c) break;
    if (attempt < MAX_ATTEMPTS) await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
  }

  const raw = result[0]?.Experience_Registration_Link__c;
  if (!raw) return null;

  const hrefMatch = raw.match(/href="([^"]+)"/);
  return hrefMatch ? hrefMatch[1].replace(/&amp;/g, '&') : null;
}

export async function clickRequiredEvent(page: Page,registerData:any) {

  const query = `SELECT Id, Name, Event_Name__c, OwnerID FROM Summit_Events__c`;
  const accessToken = await getSFAccessToken();
  const records = await runSOQL(query, accessToken);

  const matchedEvent = matchSummitEventByName(records, registerData.EventName);

  if (!matchedEvent) {
    throw new Error(`No event found matching: "${registerData.EventName}"`);
  }

  console.log(`Event found: ${matchedEvent.Name}`);

  // The list view only renders whatever page/window of rows it currently has
  // loaded, so scrolling/clicking the row is at the mercy of sort order,
  // pagination, and virtualized rendering — it can miss the row entirely even
  // with a working scroll (confirmed live: 0 DOM matches for the event name
  // and zero page scroll height change across 5 wheel attempts, i.e. the row
  // was never rendered, not just off-screen). Since we already have the
  // record's Id from SOQL, navigate straight to it instead of hunting for it
  // in the list UI.
  await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events__c/${matchedEvent.Id}/view`);
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(2000);
  // The record page's own heading renders Event_Name__c (the clean, un-prefixed
  // name), not the Name field — confirmed live 2026-11-04 when Name grew both a
  // "FY27 | " prefix and, for this event, an additional "| <team>" suffix,
  // leaving the heading showing just "Free Event Automation" while Name had
  // become "FY27 | Free Event Automation | Alumni Relations". Asserting
  // against Name here would never match once any such mangling is present.
  await expect(page.getByRole("heading", { name: matchedEvent.Event_Name__c || matchedEvent.Name, exact: false })).toBeVisible();
}

// UEP-SUMMIT UI update: ueptest (backed by the uepdevsum sandbox) moved the
// Alumni/Public filter pills under a "Group" dropdown, and filters apply
// immediately on click — no Apply button. sptest still uses the old pill +
// Apply flow. Branch on TARGET_ENV rather than detecting the UI at runtime,
// matching the existing env-gating pattern in summitEventSetupHelper.ts.
//
// Scope: only the filter-bar scenario (UEP-SUMMIT-34) exercises this Group
// dropdown behavior, so applyCategoryFilter/usesNewFilterUI are only called
// from that test — other ueptest tests are unaffected by this branch.
const NEW_FILTER_UI_ENVS = new Set(['ueptest']);

export function usesNewFilterUI(): boolean {
  return NEW_FILTER_UI_ENVS.has(process.env.TARGET_ENV ?? '');
}

// category is only used on the new UI — the old pill+Apply flow (sptest) has
// no per-category picker, just a single fixed "Alumni" pill, so it's ignored
// there (kept as an "Alumni" toggle regardless of what's passed).
export async function applyCategoryFilter(register: summitRegistrationPage, category: string) {
  if (usesNewFilterUI()) {
    await register.categoryFilterButton.click();
    await register.categoryOption(category).click();
    return;
  }

  await register.alumniFilterPill.click();
  await register.applyFilterButton.click();
}

// New-UI only. "Public" is not a real Filter_Category__c value any more (the
// field was restricted after some events were already saved with it — see
// buildSummitEventFields' Filter_Category__c comment), so there's no "Public"
// checkbox to select. Clearing the Category filter is the equivalent check:
// it removes whichever category filter applyCategoryFilter last applied, so
// every event is expected to be visible again.
export async function clearCategoryFilter(register: summitRegistrationPage) {
  // applyCategoryFilter leaves the Category checklist open (it's a multi-select
  // dropdown that doesn't auto-close on selection) — its backdrop otherwise
  // intercepts the Clear button click, so toggle it closed first.
  await register.categoryFilterButton.click();
  await register.clearFilterButton.click();
}

// Opens the "preferred networking format" combobox and selects "Group Discussions".
// Retries the click if the option didn't render in time (the dropdown occasionally
// closes again before the option list finishes rendering).
export async function selectNetworkingFormat(page: Page, register: summitRegistrationPage) {
  await register.dropdownButton.click();
  await page.waitForTimeout(1000);

  for (let attempt = 0; attempt < 3 && !(await register.groupDiscussion.isVisible()); attempt++) {
    await register.dropdownButton.click();
    await page.waitForTimeout(1000);
  }

  await expect(register.groupDiscussion, 'Networking format dropdown never opened').toBeVisible();
  await register.groupDiscussion.click();
}

// Selects a guest count from the open "Number of Guests" combobox and waits
// for the guest cards to render. No-ops if Guest 1's card is already visible
// (the combobox item is gone from the DOM once the dropdown closes, so
// re-clicking it would hang) — safe to call up front, before addGuests(),
// when a caller needs the cards rendered first (e.g. to assert per-guest
// field visibility before filling them in).
export async function selectGuestCount(page: Page, guestCount: string | number) {
  const guestCardAlreadyVisible = await page.locator("//h4[text()='Guest 1']").isVisible().catch(() => false);

  if (guestCardAlreadyVisible) {
    console.log(`Guest count already selected, skipping re-selection`);
    return;
  }

  await page.locator(`//lightning-base-combobox-item[@data-value='${guestCount}']`).click();
  console.log(`Selected guest count: ${guestCount}`);
  await page.waitForSelector("//h4[text()='Guest 1']");
}

// Case-insensitive label match (XPath 1.0 has no case-insensitive text(), so
// translate() is the standard idiom) — confirmed live 2026-12-11 (CUSTQ-003/
// CUSTQ-004) that a Guest card carrying custom Guest-type questions renders
// these two standard field labels as "First name"/"Last name" (sentence
// case), while every other Guest-registration fixture in this suite renders
// them "First Name"/"Last Name" (title case). An exact-case match broke the
// moment this suite's first Guest-type-custom-question scenario exercised it.
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const GUEST_FIRST_NAME_LABEL_XPATH = `//label[translate(normalize-space(text()), '${UPPER}', '${LOWER}')='first name']/following-sibling::div//input`;
const GUEST_LAST_NAME_LABEL_XPATH = `//label[translate(normalize-space(text()), '${UPPER}', '${LOWER}')='last name']/following-sibling::div//input`;

export async function addGuests(page: Page, registerData: any) {
  if (!registerData?.GuestCount && !registerData?.GuestDetails) {
    console.log("No guest data provided, skipping...");
    return;
  }

  if (registerData?.GuestCount) {
    await selectGuestCount(page, registerData.GuestCount);
  }

  if (!registerData?.GuestDetails) {
    console.log("No guest details provided, skipping...");
    return;
  }

  const guests = registerData.GuestDetails.split('|').map((g: string) => g.trim());

  for (let i = 0; i < guests.length; i++) {
    const [firstName, lastName, phone, relationship, email] = guests[i].split(',').map((f: string) => f.trim());
    const guestNumber = i + 1;
    const guestCard = page.locator(`//h4[text()='Guest ${guestNumber}']/ancestor::div[@class='se-guest-card']`);

    if (firstName) {
      await guestCard.locator(GUEST_FIRST_NAME_LABEL_XPATH).fill(firstName);
      console.log(`Guest ${guestNumber} FirstName: ${firstName}`);
    }

    if (lastName) {
      await guestCard.locator(GUEST_LAST_NAME_LABEL_XPATH).fill(lastName);
      console.log(`Guest ${guestNumber} LastName: ${lastName}`);
    }

    if (phone) {
      // No "Guest Phone" question is configured in GUEST_QUESTIONS, so this
      // field doesn't render on every event — probe with a bounded wait
      // instead of an unbounded fill() that hangs until the test timeout.
      const guestPhoneInput = guestCard.locator(`//label[normalize-space(text())='Guest Phone']/following-sibling::div//input`);
      const guestPhoneVisible = await guestPhoneInput.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (guestPhoneVisible) {
        await guestPhoneInput.fill(phone);
        console.log(`Guest ${guestNumber} Phone: ${phone}`);
      } else {
        console.log(`Guest Phone field not present for Guest ${guestNumber}, skipping...`);
      }
    } else {
      console.log(`Phone not provided for Guest ${guestNumber}, skipping...`);
    }

    // [Summit 48.1] Relationship to Registrant — same lightning-base-combobox
    // pattern as "Number of Guests" (see totalGuests above): target the
    // button by its aria-label and the option by its own normalize-space()
    // text, not a nested span — matching text inside the wrong shadow layer
    // is what silently breaks this control.
    //
    // The button's first click right after the First/Last Name fields
    // re-render (from being filled above) is reliably swallowed — the
    // dropdown never opens (aria-expanded stays false) — while a second
    // click opens it every time. Retry instead of a single fire-and-forget
    // click.
    if (relationship) {
      const relationshipButton = guestCard.locator(`//button[@aria-label='Relationship to registrant']`);
      // Scoped to guestCard, not page — with 2+ guests, each combobox carries
      // its own full option set in the DOM (hidden until expanded), so an
      // unscoped page-wide lookup can match another guest's collapsed
      // instance first and report false negatives on isVisible().
      const relationshipOption = guestCard.locator(`//lightning-base-combobox-item[normalize-space()='${relationship}']`);

      let opened = false;
      for (let attempt = 1; attempt <= 5 && !opened; attempt++) {
        await relationshipButton.click();
        opened = await relationshipOption.first().isVisible({ timeout: 1500 }).catch(() => false);
        if (!opened) await page.waitForTimeout(300);
      }
      if (!opened) {
        throw new Error(`Guest ${guestNumber}: "Relationship to registrant" dropdown never opened after 5 attempts`);
      }

      await relationshipOption.click();
      console.log(`Guest ${guestNumber} Relationship: ${relationship}`);
    } else {
      console.log(`Relationship not provided for Guest ${guestNumber}, skipping...`);
    }

    if (email) {
      // Same optional-question situation as Guest Phone above — Guest Email
      // is configured Required__c: false (see GUEST_QUESTIONS), so probe
      // before filling instead of an unbounded fill() that hangs if it's
      // ever missing from an event.
      const guestEmailInput = guestCard.locator(`//label[normalize-space(text())='Guest Email']/following-sibling::div//input`);
      const guestEmailVisible = await guestEmailInput.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
      if (guestEmailVisible) {
        await guestEmailInput.fill(email);
        console.log(`Guest ${guestNumber} Email: ${email}`);
      } else {
        console.log(`Guest Email field not present for Guest ${guestNumber}, skipping...`);
      }
    } else {
      console.log(`Email not provided for Guest ${guestNumber}, skipping...`);
    }
  }
}

// [Guest+Email scenario] For events like "Guest Registration Event" whose
// Guest questions are just First Name / Last Name / Guest Email (no Phone or
// Relationship), the Guests step uses a "+ Add Guest" button that appends one
// card per click, instead of the "Number of Guests" preset-count combobox
// addGuests() above drives. GuestDetails format here is deliberately simpler
// than addGuests()'s (firstName,lastName,phone,relationship) — just
// "firstName,lastName,email" per guest, pipe-separated for multiple guests —
// since this event has no Phone/Relationship questions to leave placeholders
// for. Leaving a field blank (e.g. "Noah,Bennett," with no email) is how a
// scenario deliberately submits an incomplete guest, to prove the backend
// still creates its registration record but does NOT link a Contact/Person
// Account to it — see verifyGuestPersonAccountCreated.
export async function addGuestsWithEmail(page: Page, registerData: any) {
  if (!registerData?.GuestDetails) {
    console.log("No guest details provided, skipping...");
    return;
  }

  const guests = registerData.GuestDetails.split('|').map((g: string) => g.trim());

  for (let i = 0; i < guests.length; i++) {
    const [firstName, lastName, email] = guests[i].split(',').map((f: string) => f.trim());
    const guestNumber = i + 1;

    await page.locator("//button[contains(text(),'Add Guest')]").click();
    await page.waitForSelector(`//*[normalize-space(text())='GUEST ${guestNumber}']`);

    // Same guest-card component as addGuests() above (class 'se-guest-card'),
    // just reached via a different add-mechanism — see comment above.
    const guestCard = page.locator(`//*[normalize-space(text())='GUEST ${guestNumber}']/ancestor::div[@class='se-guest-card']`);

    if (firstName) {
      await guestCard.locator(GUEST_FIRST_NAME_LABEL_XPATH).fill(firstName);
      console.log(`Guest ${guestNumber} FirstName: ${firstName}`);
    } else {
      console.log(`First name not provided for Guest ${guestNumber}, skipping...`);
    }

    if (lastName) {
      await guestCard.locator(GUEST_LAST_NAME_LABEL_XPATH).fill(lastName);
      console.log(`Guest ${guestNumber} LastName: ${lastName}`);
    } else {
      console.log(`Last name not provided for Guest ${guestNumber}, skipping...`);
    }

    if (email) {
      await guestCard.locator(`//label[normalize-space(text())='Guest Email']/following-sibling::div//input`).fill(email);
      console.log(`Guest ${guestNumber} Email: ${email}`);
    } else {
      console.log(`Email not provided for Guest ${guestNumber}, skipping...`);
    }
  }
}


export async function appointmentSelection(page: Page, registerData: any) {
  if (!registerData?.appointmentCheckBox) {
    console.log("No appointments provided, skipping...");
    return;
  }

  const appointments = registerData.appointmentCheckBox.split('|').map((a: string) => a.trim());

  for (const appointment of appointments) {
    const locator = page.locator(
      `//p[text()='${appointment}']/ancestor::div[contains(@class,'card-header')]`
    );

    const isVisible = await locator.isVisible().catch(() => false);

    if (!isVisible) {
      console.log(`Appointment not visible, skipping: "${appointment}"`);
      continue;
    }

    await locator.click();
    console.log(`Clicked appointment: "${appointment}"`);
  }
}

// Person Account matching, in priority order (per the EDF migration rules —
// Summit_Events_Registration__c.Contact__c still points at Contact, but under
// EDF every "real" person is a Person Account whose synthetic Contact sits
// behind it; matching now happens against the Account layer, not bare Contact
// fields):
//   Rule 1:   BUID (if collected) + First Name
//   Rule 2:   Exact Email + First Name + Last Name
//   Rule 2.5: Exact Phone (normalized) + First Name + Last Name
//   Rule 3:   Exact Email + Fuzzy (first-3-char prefix) First Name + Last Name
// Rules 1 and 2.5 are currently unreachable from Summit registration data —
// the form only ever collects FirstName/LastName/Email, no BUID or Phone for
// the main registrant — but are implemented per the specified rules for
// whenever that data becomes available.
export type PersonAccountMatchRule =
  | 'BUID+FirstName'
  | 'Email+FirstName+LastName'
  | 'Phone+FirstName+LastName'
  | 'Email+FuzzyFirstName+LastName';

export async function findMatchingPersonAccount(
  registerData: any
): Promise<{ accountId: string; rule: PersonAccountMatchRule } | null> {
  const email = registerData.Email?.trim().toLowerCase();
  const firstName = registerData.FirstName?.trim();
  const lastName = registerData.LastName?.trim();
  const buid = registerData.BUID?.trim();
  const phone = registerData.Phone?.trim();

  const accessToken = await getSFAccessToken();

  // Rule 1: BUID + First Name
  if (buid) {
    const rows = await runSOQL(
      `SELECT Id FROM Account WHERE IsPersonAccount = true AND zBU_BUID__pc = '${buid}' AND FirstName = '${firstName}' LIMIT 1`,
      accessToken
    );
    if (rows.length > 0) return { accountId: rows[0].Id, rule: 'BUID+FirstName' };
  }

  // Rule 2: Exact Email + First Name + Last Name
  const rule2 = await runSOQL(
    `SELECT Id FROM Account WHERE IsPersonAccount = true AND PersonEmail = '${email}' AND FirstName = '${firstName}' AND LastName = '${lastName}' LIMIT 1`,
    accessToken
  );
  if (rule2.length > 0) return { accountId: rule2[0].Id, rule: 'Email+FirstName+LastName' };

  // Rule 2.5: Exact Phone (normalized, digits only) + First Name + Last Name.
  // Phone can't be normalized inside SOQL, so pull name-matched candidates
  // and compare normalized digits in JS.
  if (phone) {
    const normalizedInputPhone = phone.replace(/\D/g, '');
    const candidates = await runSOQL(
      `SELECT Id, Phone, PersonMobilePhone, PersonHomePhone, PersonOtherPhone
       FROM Account
       WHERE IsPersonAccount = true AND FirstName = '${firstName}' AND LastName = '${lastName}'`,
      accessToken
    );
    const phoneMatch = candidates.find((c: any) =>
      [c.Phone, c.PersonMobilePhone, c.PersonHomePhone, c.PersonOtherPhone].some(
        (p: string | null) => p && p.replace(/\D/g, '') === normalizedInputPhone
      )
    );
    if (phoneMatch) return { accountId: phoneMatch.Id, rule: 'Phone+FirstName+LastName' };
  }

  // Rule 3: Exact Email + Fuzzy (first-3-char prefix, case-insensitive) First Name + Last Name.
  // SOQL LIKE with a trailing wildcard gives us the prefix match natively.
  const firstNamePrefix = firstName.slice(0, 3);
  const rule3 = await runSOQL(
    `SELECT Id FROM Account WHERE IsPersonAccount = true AND PersonEmail = '${email}' AND LastName = '${lastName}' AND FirstName LIKE '${firstNamePrefix}%' LIMIT 1`,
    accessToken
  );
  if (rule3.length > 0) return { accountId: rule3[0].Id, rule: 'Email+FuzzyFirstName+LastName' };

  return null;
}

// Run BEFORE registration
export async function checkPersonAccountExists(
  registerData: any
): Promise<{ exists: boolean; accountId: string | null; rule: PersonAccountMatchRule | null }> {
  const match = await findMatchingPersonAccount(registerData);

  console.log(match
    ? `ℹ️ Matching Person Account found before registration | Account Id: ${match.accountId} | Rule: ${match.rule}`
    : `ℹ️ No matching Person Account found before registration — new one should be created`
  );

  return { exists: !!match, accountId: match?.accountId ?? null, rule: match?.rule ?? null };
}

// Standalone duplicate guard: fails if more than one Person Account exists
// for the given email. Shared by verifyPersonAccountCreatedOrTagged and
// verifyRegistrationLinkedToExistingPersonAccount, and callable directly from
// a test step when the duplicate check itself is what's being verified.
export async function verifyNoDuplicatePersonAccountsForEmail(email: string): Promise<boolean> {
  const accessToken = await getSFAccessToken();
  const normalizedEmail = email.trim().toLowerCase();

  const accounts = await runSOQL(
    `SELECT Id, FirstName, LastName, PersonEmail, CreatedDate
     FROM Account
     WHERE IsPersonAccount = true AND PersonEmail = '${normalizedEmail}'
     ORDER BY CreatedDate ASC`,
    accessToken
  );

  if (accounts.length > 1) {
    console.error(`❌ Duplicate Person Accounts found for ${normalizedEmail} — Total: ${accounts.length}`);
    accounts.forEach((a: any, i: number) =>
      console.error(`  Duplicate ${i + 1}: Id=${a.Id} | Name=${a.FirstName} ${a.LastName} | CreatedDate=${a.CreatedDate}`)
    );
    return false;
  }

  console.log(`✅ No duplicate Person Accounts for ${normalizedEmail} — Total: ${accounts.length}`);
  return true;
}

// Orgs this suite is allowed to permanently delete Person Accounts in. A
// dynamically-created PA only exists because THIS run's makeUniqueEmail/
// makeUniqueName minted a brand-new identity, so deleting it is cleanup of
// our own throwaway data — but it's still an irreversible write against a
// shared sandbox, so it gets the same explicit-allow-list treatment as
// summitEventSetupHelper.ts's SELF_HEAL_ENVS: a future real env (e.g. an
// actual "prod") is safe-by-default and must be added here on purpose.
const PERSON_ACCOUNT_CLEANUP_ENVS = new Set(['sptest', 'ueptest', 'spdevint', 'uepdevint']);

function assertPersonAccountDeletionAllowed(context: string): void {
  const targetEnv = process.env.TARGET_ENV;
  if (!targetEnv || !PERSON_ACCOUNT_CLEANUP_ENVS.has(targetEnv)) {
    throw new Error(
      `Person Account deletion blocked: TARGET_ENV "${targetEnv}" is not in the cleanup allow-list ` +
        `(${[...PERSON_ACCOUNT_CLEANUP_ENVS].join(', ')}). Refusing to delete (${context}).`
    );
  }
}

// Deletes exactly ONE Person Account by an Id the caller already resolved and
// verified moments earlier — never by re-querying on email/name, so this can
// never sweep up any record beyond the one it's handed. Only ever pass in an
// Id this same run's own registration just created: never one where
// accountExistedBefore was true, and never one a scenario deliberately reuses
// across runs (e.g. a static-email "existing Person Account" case) — deleting
// either of those would remove someone else's data or break the very
// match/reuse behavior that scenario exists to prove.
export async function deletePersonAccountById(accountId: string | null | undefined, context: string): Promise<void> {
  if (!accountId) {
    console.warn(`⚠️ deletePersonAccountById: no Account Id to delete (${context}) — skipping`);
    return;
  }

  assertPersonAccountDeletionAllowed(context);

  const accessToken = await getSFAccessToken();
  try {
    await deleteRecord('Account', accountId, accessToken);
    console.log(`🗑️ Deleted dynamically-created Person Account ${accountId} (${context})`);
  } catch (error: any) {
    console.error(`❌ Failed to delete Person Account ${accountId} (${context}) — it remains in the org`);
    throw error;
  }
}

// Run AFTER registration. Summit_Events_Registration__c.Contact__c still
// points at Contact (schema unchanged by EDF) — but under Person Accounts
// every real person's Contact is the synthetic record sitting behind an
// Account, so we resolve Contact__c -> Contact.AccountId -> the Person
// Account and validate at that layer instead of on the Contact's own fields.
export async function verifyPersonAccountCreatedOrTagged(
  registerData: any,
  accountExistedBefore: boolean,
  existingAccountId: string | null = null
) {
  const email = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();

  const accessToken = await getSFAccessToken();

  // Get the Registered record
  const registrationQuery = `
    SELECT Id, Contact__c, CreatedDate
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}'
      AND Status__c = 'Registered'
    ORDER BY CreatedDate DESC
  `;

  // Contact__c (and the Person Account behind it) is populated by backend
  // Salesforce automation after the registration record is created, on its
  // own schedule — poll instead of trusting one fixed wait to always be
  // enough. A genuine duplicate (>1 registration) is a real failure, not a
  // propagation delay, so that case returns immediately without retrying.
  let account: { Id: string; IsPersonAccount: boolean } | null = null;
  let lastError = '';

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const registrations = await runSOQL(registrationQuery, accessToken);

    if (registrations.length > 1) {
      console.error(`❌ Duplicate registrations found for ${email} — Total: ${registrations.length}`);
      registrations.forEach((r: any, i: number) => {
        console.error(`  Duplicate ${i + 1}: Id=${r.Id} | CreatedDate=${r.CreatedDate}`);
      });
      return false;
    }

    if (registrations.length === 0) {
      lastError = `No Registered record found for ${firstName} (${email})`;
    } else {
      const registration = registrations[0];

      if (!registration.Contact__c) {
        lastError = `Registration ${registration.Id} has no Contact__c linked yet`;
      } else {
        const contactRows = await runSOQL(
          `SELECT Id, AccountId, Account.Id, Account.IsPersonAccount
           FROM Contact
           WHERE Id = '${registration.Contact__c}'`,
          accessToken
        );

        if (contactRows.length === 0) {
          lastError = `Contact__c (${registration.Contact__c}) on registration ${registration.Id} does not resolve to a real Contact`;
        } else if (!contactRows[0].Account || !contactRows[0].Account.IsPersonAccount) {
          lastError = `Registration's Contact is not backed by a Person Account yet | Contact: ${registration.Contact__c} | AccountId: ${contactRows[0].AccountId ?? 'none'}`;
        } else {
          account = contactRows[0].Account;
        }
      }
    }

    if (account) break;
    if (attempt < MAX_ATTEMPTS) {
      await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
    }
  }

  if (!account) {
    console.error(`❌ ${lastError} (gave up after ${(MAX_ATTEMPTS * POLL_INTERVAL_MS) / 1000}s)`);
    return false;
  }

  // Check for duplicate Person Accounts for this email
  if (!(await verifyNoDuplicatePersonAccountsForEmail(email))) {
    return false;
  }

  // Pre-existing match — confirm the SAME Person Account was reused, not duplicated
  if (accountExistedBefore) {
    if (!existingAccountId) {
      console.error(`❌ Person Account existed before registration but no pre-existing Account Id was captured to compare against`);
      return false;
    }
    if (account.Id !== existingAccountId) {
      console.error(`❌ Existing Person Account was not reused — expected linkage to pre-existing Account Id: ${existingAccountId}, but found: ${account.Id}`);
      return false;
    }
    console.log(`✅ Pre-existing Person Account correctly reused and tagged | Account Id: ${account.Id}`);
    return true;
  }

  // 4b. No match — confirm a NEW Person Account was created
  // (zBU_Unverified_Contact__pc check removed — field not yet deployed to this org)
  console.log(`✅ New Person Account created | Account Id: ${account.Id}`);
  return true;
}

// Run AFTER a second/subsequent registration for an email that already has a
// Person Account (e.g. the same person registering again under a nickname /
// first-name variant). verifyPersonAccountCreatedOrTagged assumes exactly one
// Summit_Events_Registration__c row per email, which no longer holds once a
// second legitimate registration exists — so this narrows the lookup to THIS
// specific attempt (Email + First Name) instead.
export async function verifyRegistrationLinkedToExistingPersonAccount(
  registerData: any,
  expectedAccountId: string
) {
  const email = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();

  const accessToken = await getSFAccessToken();

  const registrationQuery = `
    SELECT Id, Contact__c
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}'
      AND Registrant_First_Name__c = '${firstName}'
      AND Status__c = 'Registered'
    ORDER BY CreatedDate DESC
    LIMIT 1
  `;

  // Same propagation-delay concern as verifyPersonAccountCreatedOrTagged —
  // poll for Contact__c/Account tagging instead of trusting one fixed wait.
  let account: { Id: string; IsPersonAccount: boolean } | null = null;
  let lastError = '';

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const registrations = await runSOQL(registrationQuery, accessToken);

    if (registrations.length === 0) {
      lastError = `No Registered record found for ${firstName} (${email})`;
    } else {
      const registration = registrations[0];

      if (!registration.Contact__c) {
        lastError = `Registration ${registration.Id} has no Contact__c linked yet`;
      } else {
        const contactRows = await runSOQL(
          `SELECT Id, AccountId, Account.Id, Account.IsPersonAccount
           FROM Contact
           WHERE Id = '${registration.Contact__c}'`,
          accessToken
        );

        if (contactRows.length === 0) {
          lastError = `Contact__c (${registration.Contact__c}) on registration ${registration.Id} does not resolve to a real Contact`;
        } else if (!contactRows[0].Account || !contactRows[0].Account.IsPersonAccount) {
          lastError = `Registration's Contact is not backed by a Person Account yet | Contact: ${registration.Contact__c}`;
        } else {
          account = contactRows[0].Account;
        }
      }
    }

    if (account) break;
    if (attempt < MAX_ATTEMPTS) {
      await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
    }
  }

  if (!account) {
    console.error(`❌ ${lastError} (gave up after ${(MAX_ATTEMPTS * POLL_INTERVAL_MS) / 1000}s)`);
    return false;
  }

  if (account.Id !== expectedAccountId) {
    console.error(`❌ Registration linked to a different Person Account than expected | Expected: ${expectedAccountId} | Found: ${account.Id}`);
    return false;
  }

  // No new/duplicate Person Account should exist for this email either
  if (!(await verifyNoDuplicatePersonAccountsForEmail(email))) {
    return false;
  }

  console.log(`✅ Registration for "${firstName}" correctly linked to existing Person Account | Account Id: ${account.Id}`);
  return true;
}

// Confirms event metadata (event name + registration timestamp) is reachable
// FROM the Contact/Person Account side, not just forward from the
// registration's own Contact__c lookup. Resolves the synthetic Contact behind
// the Person Account and queries registrations by that Contact__c — the same
// path a "Summit Events Registrations" related list on the Contact page would
// use — so this proves the association is real from either direction, not
// just the direction verifyPersonAccountCreatedOrTagged already checks.
export async function verifyEventMetadataAssociatedWithContact(
  registerData: any,
  accountId: string
): Promise<boolean> {
  const email = registerData.Email.trim().toLowerCase();
  const accessToken = await getSFAccessToken();

  const contactRows = await runSOQL(
    `SELECT Id FROM Contact WHERE AccountId = '${accountId}'`,
    accessToken
  );

  if (contactRows.length === 0) {
    console.error(`❌ No Contact found under Person Account ${accountId} — cannot verify event metadata association`);
    return false;
  }

  const contactIds = contactRows.map((c: any) => `'${c.Id}'`).join(',');

  const registrations = await runSOQL(
    `SELECT Id, Event_Name__c, CreatedDate
     FROM Summit_Events_Registration__c
     WHERE Contact__c IN (${contactIds})
       AND Registrant_Email__c = '${email}'
       AND Status__c = 'Registered'
     ORDER BY CreatedDate DESC
     LIMIT 1`,
    accessToken
  );

  if (registrations.length === 0) {
    console.error(`❌ No Summit_Events_Registration__c reachable from the Contact(s) under Person Account ${accountId} for ${email}`);
    return false;
  }

  const registration = registrations[0];

  if (!registration.Event_Name__c) {
    console.error(`❌ Registration ${registration.Id} reachable from the Contact has no Event_Name__c metadata`);
    return false;
  }

  if (!registration.CreatedDate) {
    console.error(`❌ Registration ${registration.Id} reachable from the Contact has no CreatedDate (registration timestamp) metadata`);
    return false;
  }

  console.log(`✅ Event metadata reachable from Contact record | Event: ${registration.Event_Name__c} | Registered: ${registration.CreatedDate}`);
  return true;
}

// "Has created date/by recorded" — confirms both standard Salesforce audit
// fields are populated on the registration AND on the Person Account
// created/tagged for it. These are platform-managed fields Salesforce always
// stamps on insert, so this guards against a broken data path (e.g. a
// record actually created some other way that bypassed normal insert) rather
// than a business rule that could plausibly fail on its own.
export async function verifyCreatedAuditFields(
  registerData: any,
  accountId: string
): Promise<boolean> {
  const email = registerData.Email.trim().toLowerCase();
  const accessToken = await getSFAccessToken();

  const registrations = await runSOQL(
    `SELECT Id, CreatedDate, CreatedById
     FROM Summit_Events_Registration__c
     WHERE Registrant_Email__c = '${email}' AND Status__c = 'Registered'
     ORDER BY CreatedDate DESC
     LIMIT 1`,
    accessToken
  );

  if (registrations.length === 0) {
    console.error(`❌ No Registered record found for ${email} — cannot verify audit fields`);
    return false;
  }

  const registration = registrations[0];

  if (!registration.CreatedDate || !registration.CreatedById) {
    console.error(`❌ Registration ${registration.Id} missing audit fields | CreatedDate: ${registration.CreatedDate} | CreatedById: ${registration.CreatedById}`);
    return false;
  }

  const [account] = await runSOQL(
    `SELECT Id, CreatedDate, CreatedById FROM Account WHERE Id = '${accountId}'`,
    accessToken
  );

  if (!account?.CreatedDate || !account?.CreatedById) {
    console.error(`❌ Person Account ${accountId} missing audit fields | CreatedDate: ${account?.CreatedDate} | CreatedById: ${account?.CreatedById}`);
    return false;
  }

  console.log(`✅ Audit fields recorded | Registration CreatedDate: ${registration.CreatedDate} by ${registration.CreatedById} | Account CreatedDate: ${account.CreatedDate} by ${account.CreatedById}`);
  return true;
}

export async function verifyGuestRegistration(registerData: any) {
  if (!registerData?.GuestDetails) {
    console.log("No guest details provided, skipping...");
    return true;
  }

  const accessToken = await getSFAccessToken();
  const guests = registerData.GuestDetails.split('|').map((g: string) => g.trim());

  // 1. Get the main attendee's registration CreatedDate as reference point
  const attendeeQuery = `
    SELECT Id, CreatedDate
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${registerData.Email.trim().toLowerCase()}'
      AND Registrant_First_Name__c = '${registerData.FirstName.trim()}'
    ORDER BY CreatedDate DESC
    LIMIT 1
  `;

  const attendeeReg = await runSOQL(attendeeQuery, accessToken);

  if (attendeeReg.length === 0) {
    console.error(`❌ Could not find main attendee registration to use as reference`);
    return false;
  }

  const registrationCreatedAt = new Date(attendeeReg[0].CreatedDate);
  console.log(`ℹ️ Main attendee registration CreatedDate: ${registrationCreatedAt.toISOString()}`);

  // 2. Check each guest
  for (const guest of guests) {
    const [firstName, lastName, , relationship] = guest.split(',').map((f: string) => f.trim());

    const registrationQuery = `
      SELECT Id, Registrant_First_Name__c, Registrant_Last_Name__c, Contact__c, CreatedDate, Registrant_Other_Relationship__c
      FROM Summit_Events_Registration__c
      WHERE Registrant_First_Name__c = '${firstName}'
        AND Registrant_Last_Name__c = '${lastName}'
      ORDER BY CreatedDate DESC
      LIMIT 1
    `;

    const registrations = await runSOQL(registrationQuery, accessToken);

    if (registrations.length === 0) {
      console.error(`❌ No registration record found for guest: ${firstName} ${lastName}`);
      return false;
    }

    const registration = registrations[0];
    const guestRecordCreatedAt = new Date(registration.CreatedDate);

    // 3. Verify guest record was created after main attendee registration
    if (guestRecordCreatedAt < registrationCreatedAt) {
      console.error(`❌ Guest record for ${firstName} ${lastName} was created BEFORE the registration`);
      console.error(`  Guest CreatedDate: ${guestRecordCreatedAt.toISOString()}`);
      console.error(`  Registration CreatedDate: ${registrationCreatedAt.toISOString()}`);
      return false;
    }

    console.log(`✅ Guest record created after registration: ${firstName} ${lastName} | CreatedDate: ${guestRecordCreatedAt.toISOString()}`);

    // 4. Verify Contact__c is null
    if (registration.Contact__c !== null && registration.Contact__c !== undefined) {
      console.error(`❌ Contact was created for guest ${firstName} ${lastName} — Contact__c: ${registration.Contact__c}`);
      return false;
    }

    console.log(`✅ No contact created for guest: ${firstName} ${lastName} | Contact__c is null`);

    // 5. [Summit 48.1] Verify the "Relationship to Registrant" answer landed on
    // Registrant_Other_Relationship__c, when GuestDetails supplied one.
    if (relationship) {
      if (registration.Registrant_Other_Relationship__c !== relationship) {
        console.error(
          `❌ Relationship mismatch for guest ${firstName} ${lastName} | Expected: "${relationship}" | Found: "${registration.Registrant_Other_Relationship__c}"`
        );
        return false;
      }
      console.log(`✅ Relationship to Registrant verified for guest: ${firstName} ${lastName} | ${relationship}`);
    }
  }

  return true;
}

// [Guest+Email scenario] Run AFTER a "Guest Registration Event"-style
// registration (addGuestsWithEmail) is submitted. Unlike verifyGuestRegistration
// above — which asserts every guest's Contact__c stays null, since those
// events never collect a guest email — this event's Guest Email question
// means a *complete* guest (First + Last + Email all present) is expected to
// get its own Person Account, the same Contact__c -> Account.IsPersonAccount
// linkage verifyPersonAccountCreatedOrTagged checks for the main registrant.
// An *incomplete* guest (missing any one of the three) still gets a
// registration record — none of these questions are Required__c on this
// event, so the UI happily submits an incomplete guest — but that
// registration's Contact__c must stay null; no Contact/Person Account should
// ever get linked to it.
//
// GuestDetails guests are identified by First+Last Name (both must be
// supplied); Email is the field a scenario leaves blank to model "missing a
// field" — see addGuestsWithEmail's comment for the data format. Email is
// read from the LAST comma-separated field rather than a fixed index so this
// also works against addGuests()'s 5-field "firstName,lastName,phone,
// relationship,email" format, not just addGuestsWithEmail()'s 3-field one.
export async function verifyGuestPersonAccountCreated(registerData: any): Promise<boolean> {
  if (!registerData?.GuestDetails) {
    console.log("No guest details provided, skipping...");
    return true;
  }

  const accessToken = await getSFAccessToken();
  const guests = registerData.GuestDetails.split('|').map((g: string) => g.trim());
  let allPassed = true;

  for (const guest of guests) {
    const parts = guest.split(',').map((f: string) => f.trim());
    const [firstName, lastName] = parts;
    const emailRaw = parts.length > 2 ? parts[parts.length - 1] : '';
    const email = emailRaw ? emailRaw.toLowerCase() : '';

    if (!firstName || !lastName) {
      console.error(`❌ verifyGuestPersonAccountCreated requires First+Last Name to identify a guest record, got: "${guest}"`);
      allPassed = false;
      continue;
    }

    if (email) {
      // Complete guest — poll for the registration to appear and its
      // Contact__c to resolve to a real Person Account (async backend
      // automation, same propagation-delay concern as the main registrant's
      // verifyPersonAccountCreatedOrTagged).
      const registrationQuery = `
        SELECT Id, Contact__c
        FROM Summit_Events_Registration__c
        WHERE Registrant_First_Name__c = '${firstName}'
          AND Registrant_Last_Name__c = '${lastName}'
          AND Registrant_Email__c = '${email}'
        ORDER BY CreatedDate DESC
        LIMIT 1
      `;

      let account: { Id: string; PersonEmail: string } | null = null;
      let lastError = '';

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const registrations = await runSOQL(registrationQuery, accessToken);

        if (registrations.length === 0) {
          lastError = `No registration record found for guest ${firstName} ${lastName} (${email})`;
        } else {
          const registration = registrations[0];

          if (!registration.Contact__c) {
            lastError = `Guest registration ${registration.Id} (${firstName} ${lastName}) has no Contact__c linked yet`;
          } else {
            const contactRows = await runSOQL(
              `SELECT Id, AccountId, Account.Id, Account.IsPersonAccount, Account.PersonEmail
               FROM Contact
               WHERE Id = '${registration.Contact__c}'`,
              accessToken
            );

            if (contactRows.length === 0) {
              lastError = `Contact__c (${registration.Contact__c}) on guest registration ${registration.Id} does not resolve to a real Contact`;
            } else if (!contactRows[0].Account || !contactRows[0].Account.IsPersonAccount) {
              lastError = `Guest registration's Contact is not backed by a Person Account yet | Contact: ${registration.Contact__c}`;
            } else {
              account = contactRows[0].Account;
            }
          }
        }

        if (account) break;
        if (attempt < MAX_ATTEMPTS) {
          await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
        }
      }

      if (!account) {
        console.error(`❌ ${lastError} (gave up after ${(MAX_ATTEMPTS * POLL_INTERVAL_MS) / 1000}s)`);
        allPassed = false;
        continue;
      }

      if (account.PersonEmail && account.PersonEmail.toLowerCase() !== email) {
        console.error(`❌ Guest Person Account email mismatch for ${firstName} ${lastName} | Expected: ${email} | Found: ${account.PersonEmail}`);
        allPassed = false;
        continue;
      }

      console.log(`✅ Person Account created/tagged for guest ${firstName} ${lastName} | Account Id: ${account.Id}`);
    } else {
      // Incomplete guest (missing Email) — a registration record IS still
      // expected to be created; what must NOT happen is a Contact__c/Person
      // Account ever getting linked to it. Wait the same total window a
      // legitimate guest's Person Account linkage would take to propagate
      // (see MAX_ATTEMPTS/POLL_INTERVAL_MS above) before checking, so a
      // slow/buggy async linkage isn't missed by checking too early.
      await new Promise(res => setTimeout(res, POLL_INTERVAL_MS * MAX_ATTEMPTS));

      const registrations = await runSOQL(
        `SELECT Id, Contact__c
         FROM Summit_Events_Registration__c
         WHERE Registrant_First_Name__c = '${firstName}'
           AND Registrant_Last_Name__c = '${lastName}'
         ORDER BY CreatedDate DESC
         LIMIT 1`,
        accessToken
      );

      if (registrations.length === 0) {
        console.error(`❌ No registration record found for incomplete guest ${firstName} ${lastName} — a registration should still be created even without an email`);
        allPassed = false;
        continue;
      }

      if (registrations[0].Contact__c) {
        console.error(`❌ Incomplete guest ${firstName} ${lastName} (missing a required field) incorrectly got a Contact/Person Account linked — registration ${registrations[0].Id} | Contact__c: ${registrations[0].Contact__c}`);
        allPassed = false;
        continue;
      }

      console.log(`✅ Incomplete guest ${firstName} ${lastName} correctly got a registration record with no Contact/Person Account linked | Registration Id: ${registrations[0].Id}`);
    }
  }

  return allPassed;
}

// Run AFTER a paid registration is submitted
export async function verifySummitEventFeeAndPayment(registerData: any) {
  const email     = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();
  const lastName  = registerData.LastName.trim();

  const accessToken = await getSFAccessToken();

  const registrationQuery = `
    SELECT Id, Event__c
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}'
      AND Registrant_First_Name__c = '${firstName}'
      AND Registrant_Last_Name__c = '${lastName}'
      AND Status__c = 'Registered'
    ORDER BY CreatedDate DESC
    LIMIT 1
  `;

  let registrations: any[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    registrations = await runSOQL(registrationQuery, accessToken);

    if (registrations.length > 0) break;

    if (attempt < MAX_ATTEMPTS) {
      await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
    }
  }

  if (registrations.length === 0) {
    console.error(`❌ No Registered record found for ${firstName} ${lastName} (${email})`);
    return false;
  }

  const registrationId = registrations[0].Id;
  const eventId = registrations[0].Event__c;

  // 0. Event currency — read from the event BEFORE validating the fee record,
  // since the fee's amount is only meaningful in the context of the
  // currency the event was configured with (zBU_Currency__c, e.g. "USD").
  const [event] = await runSOQL(`SELECT Id, zBU_Currency__c FROM Summit_Events__c WHERE Id = '${eventId}'`, accessToken);
  const eventCurrency = event?.zBU_Currency__c;

  if (!eventCurrency) {
    console.error(`❌ Event ${eventId} has no zBU_Currency__c configured — cannot validate fee currency`);
    return false;
  }
  console.log(`ℹ️ Event ${eventId} currency: ${eventCurrency}`);

  // 1. Summit Events Fee — must be created once payment is submitted
  const feeQuery = `
    SELECT Id, Event_Fee_Type__c, Event_Fee__c
    FROM Summit_Events_Fee__c
    WHERE Event_Registration__c = '${registrationId}'
  `;
  const fees = await runSOQL(feeQuery, accessToken);

  if (fees.length === 0) {
    console.error(`❌ No Summit_Events_Fee__c record created for registration ${registrationId}`);
    return false;
  }
  console.log(`✅ ${fees.length} Summit_Events_Fee__c record(s) created for registration ${registrationId}`);

  // Validate every fee record actually carries a value in that currency —
  // Event_Fee__c is the only currency-typed field on this object (the org
  // has no separate CurrencyIsoCode field), so a populated amount is what
  // "has a currency value" means here.
  const feesMissingAmount = fees.filter((f: any) => f.Event_Fee__c === null || f.Event_Fee__c === undefined);
  if (feesMissingAmount.length > 0) {
    console.error(`❌ ${feesMissingAmount.length} Summit_Events_Fee__c record(s) missing a fee amount (currency: ${eventCurrency})`);
    return false;
  }
  console.log(`✅ Summit_Events_Fee__c record(s) have a fee amount set | Currency: ${eventCurrency}`);

  // 2. Summit Events Payment — must be created, and only for a successful ("Received") payment
  const paymentQuery = `
    SELECT Id, Payment_Status__c, Payment_Amount__c
    FROM Summit_Events_Payment__c
    WHERE Event_Registration__c = '${registrationId}'
  `;
  const payments = await runSOQL(paymentQuery, accessToken);

  if (payments.length === 0) {
    console.error(`❌ No Summit_Events_Payment__c record created for registration ${registrationId}`);
    return false;
  }

  const payment = payments[0];

  const checks = {
    singlePayment: { pass: payments.length === 1,                       expected: 1,          received: payments.length },
    paymentStatus: { pass: payment.Payment_Status__c === 'Received',    expected: 'Received', received: payment.Payment_Status__c },
  };

  const failed = Object.entries(checks).filter(([_, v]) => !v.pass);

  if (failed.length > 0) {
    console.error("Summit_Events_Payment__c validation failed. Mismatched fields:");
    for (const [field, { expected, received }] of failed) {
      console.error(`  ${field}: expected "${expected}" | received "${received}"`);
    }
    return false;
  }

  console.log(`✅ Summit_Events_Payment__c created with Payment_Status__c = "Received" | Amount: $${payment.Payment_Amount__c}`);
  return true;
}

// [PAY-012] Calls SummitEventsPaymentService.calculateFees() directly via
// the Tooling API's executeAnonymous — the real signature is
// calculateFees(Id registrationId, String multiReg, String summitEventsCookie),
// not the simple (fee, additionalFee, donation) a plain reading of the test
// case suggests. It's bound to an actual Summit_Events_Registration__c
// record and gated by an ownership check against an ENCRYPTED session
// cookie (confirmed live 2026-11-12) that only a real browser holds mid-
// registration — there is no way to fabricate a valid one from Apex alone.
// Call this with `page` still on the live registration (any step from
// "Your Information" onward — the cookie and a "Started"/"Registered"
// Summit_Events_Registration__c row both exist by then) and the SAME
// registerData used to drive that registration.
export async function calculateFeesViaApex(page: Page, registerData: any): Promise<any> {
  const cookies = await page.context().cookies();
  const summitCookie = cookies.find(c => c.name === 'LSKey-c$SummitEvents');
  if (!summitCookie) {
    throw new Error('LSKey-c$SummitEvents cookie not found — is the page still on a live registration?');
  }

  const email = registerData.Email.trim().toLowerCase();
  const accessToken = await getSFAccessToken();

  const [registration] = await runSOQL(
    `SELECT Id FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${email}' ORDER BY CreatedDate DESC LIMIT 1`,
    accessToken
  );
  if (!registration) {
    throw new Error(`No Summit_Events_Registration__c found for ${email} — calculateFeesViaApex needs one to already exist.`);
  }

  await ensureTraceFlagForCurrentUser(accessToken);

  // Cookie value must be passed exactly as the browser stores it (still
  // percent-encoded) — confirmed live: calculateFees itself decrypts via
  // SummitEventsShared.getSummitEventsInfo, which expects the raw
  // document.cookie value, not a decodeURIComponent'd one (that variant
  // throws "Session not found. Please reload the registration page.").
  const marker = 'FEE_RESULT_JSON:';
  const anonymousBody = `
    SummitEventsPaymentService.FeeCalculation result =
      SummitEventsPaymentService.calculateFees('${registration.Id}', null, '${summitCookie.value.replace(/'/g, "\\'")}');
    System.debug('${marker}' + JSON.serialize(result));
  `;
  await executeAnonymousApex(anonymousBody, accessToken);

  // The log can take a moment to land after executeAnonymous returns.
  let debugLine: string | null = null;
  for (let attempt = 1; attempt <= 3 && !debugLine; attempt++) {
    if (attempt > 1) await new Promise(res => setTimeout(res, 2000));
    debugLine = await getLatestApexDebugLine(marker, accessToken);
  }
  if (!debugLine) {
    throw new Error('calculateFeesViaApex: no FEE_RESULT_JSON debug line found in the latest ApexLog.');
  }

  return JSON.parse(debugLine);
}

// Run AFTER a payment attempt that is expected to be declined/fail
export async function verifyNoPaymentCreatedOnFailedPayment(registerData: any) {
  const email     = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();
  const lastName  = registerData.LastName.trim();

  const accessToken = await getSFAccessToken();

  // A failed payment leaves the registration at "Started" — it never reaches "Registered"
  const registrationQuery = `
    SELECT Id, Status__c
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}'
      AND Registrant_First_Name__c = '${firstName}'
      AND Registrant_Last_Name__c = '${lastName}'
    ORDER BY CreatedDate DESC
    LIMIT 1
  `;

  let registrations: any[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    registrations = await runSOQL(registrationQuery, accessToken);

    if (registrations.length > 0) break;

    if (attempt < MAX_ATTEMPTS) {
      await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
    }
  }

  if (registrations.length === 0) {
    console.error(`❌ No registration record found for ${firstName} ${lastName} (${email}) after declined payment attempt`);
    return false;
  }

  const registration = registrations[0];

  if (registration.Status__c === 'Registered') {
    console.error(`❌ Registration was marked "Registered" despite a declined payment | Id: ${registration.Id}`);
    return false;
  }
  console.log(`✅ Registration correctly did not reach "Registered" | Status: ${registration.Status__c}`);

  const paymentQuery = `
    SELECT Id, Payment_Status__c
    FROM Summit_Events_Payment__c
    WHERE Event_Registration__c = '${registration.Id}'
  `;
  const payments = await runSOQL(paymentQuery, accessToken);

  if (payments.length > 0) {
    console.error(`❌ Summit_Events_Payment__c record(s) were created despite a declined payment: ${JSON.stringify(payments)}`);
    return false;
  }

  console.log(`✅ No Summit_Events_Payment__c record created for declined payment | Registration Id: ${registration.Id}`);
  return true;
}

// Dedicated (longer) retry budget for verifyRegistrationCancelled only — kept
// separate from the shared MAX_ATTEMPTS/POLL_INTERVAL_MS above rather than
// bumping those, since that constant is reused by ~10 other polling
// functions (Person Account linkage checks, etc.) whose own timeout was
// already deliberately tuned/accepted elsewhere (see
// summit_personaccount_propagation_delay memory) — widening it here would
// silently slow down every one of those unrelated call sites too.
// Confirmed live 2026-12-11: manually cancelling via the Experience Cancel
// Link DOES flip Status__c to "Cancelled" correctly — it just lands after the
// shared 60s budget (4 x 15s) had already given up, which is what made
// CANC-003 flake/fail even though there's no real product bug here.
const CANCELLATION_POLL_INTERVAL_MS = 15_000;
const CANCELLATION_MAX_ATTEMPTS = 10; // 10 x 15s = 150s

// [UEP-SUMMIT-56] Confirms the Registration record's Status__c is explicitly
// "Cancelled" (not just "no longer Registered") once a cancellation has been saved.
export async function verifyRegistrationCancelled(registerData: any) {
  if (!registerData?.Email || !registerData?.FirstName || !registerData?.LastName) {
    console.error("verifyRegistrationCancelled called with incomplete data:", registerData);
    return false;
  }

  const email     = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();
  const lastName  = registerData.LastName.trim();

  const query = `
    SELECT Status__c, Registrant_Email__c, Registrant_First_Name__c, Registrant_Last_Name__c, Event_Name__c
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}'
      AND Registrant_First_Name__c = '${firstName}'
      AND Registrant_Last_Name__c = '${lastName}'
    ORDER BY LastModifiedDate DESC
    LIMIT 1
  `;

  const accessToken = await getSFAccessToken();

  let result: any[] = [];
  for (let attempt = 1; attempt <= CANCELLATION_MAX_ATTEMPTS; attempt++) {
    result = await runSOQL(query, accessToken);

    if (result.length > 0 && result[0].Status__c === 'Cancelled') {
      console.log("Cancelled Record Found");
      break;
    }

    if (attempt < CANCELLATION_MAX_ATTEMPTS) {
      await new Promise(res => setTimeout(res, CANCELLATION_POLL_INTERVAL_MS));
    }
  }

  if (result.length === 0) {
    console.error(`No registration found for ${firstName} ${lastName} (${email}) after ${(CANCELLATION_MAX_ATTEMPTS * CANCELLATION_POLL_INTERVAL_MS) / 1000}s`);
    return false;
  }

  const record = result[0];

  if (record.Status__c !== 'Cancelled') {
    console.error(`❌ Registration Status__c is "${record.Status__c}", expected "Cancelled" | ${firstName} ${lastName} | ${record.Event_Name__c}`);
    return false;
  }

  console.log(`✅ Registration Status__c confirmed "Cancelled" for ${record.Registrant_First_Name__c} ${record.Registrant_Last_Name__c} | ${record.Event_Name__c}`);
  return true;
}

export async function cancelRegistration(page:Page,registerData:any)
{
        const summitSF = new summitEventSF(page,registerData);

        // The "Summit Events Registrations" related list is virtualized/paginated
        // the same way the main Summit Events list is (see clickRequiredEvent's
        // comment above) — a just-created registration can fail to render into
        // the visible rows no matter how much getEVRLinkByName scrolls, timing
        // out even though the record demonstrably exists in Salesforce (it was
        // just found via SOQL in verifyRegistration moments earlier). Resolve the
        // registration's Id via SOQL here too and navigate straight to its own
        // record page, bypassing the related list UI entirely — same fix, same
        // reasoning as clickRequiredEvent already applies to the parent event.
        const email = registerData.Email.trim().toLowerCase();
        const accessToken = await getSFAccessToken();
        const records = await runSOQL(
          `SELECT Id FROM Summit_Events_Registration__c WHERE Registrant_Email__c = '${email}' AND Status__c = 'Registered'`,
          accessToken
        );

        if (records.length === 0) {
          throw new Error(`No "Registered" Summit_Events_Registration__c found for ${email} — nothing to cancel.`);
        }

        await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events_Registration__c/${records[0].Id}/view`);
        await page.waitForLoadState('domcontentloaded');
        console.log(`Opened registration record for ${registerData.FirstName} ${registerData.LastName}`);

        await summitSF.editRegistrationStatus.click();
        await summitSF.registrationStatusField.scrollIntoViewIfNeeded();
        await summitSF.registrationStatusField.click();
        await summitSF.cancelledStatusValue.click();
        console.log(`Selected "Cancelled" status for ${registerData.FirstName} ${registerData.LastName}`);

        await summitSF.saveEdit.click();
        console.log(`Saved cancellation for ${registerData.FirstName} ${registerData.LastName}, verifying against Salesforce...`);

        // verifyRegistration polls for a *present* "Registered" row, so it returns
        // true the instant it sees one — it can't tell a genuinely-still-registered
        // record apart from a save that hasn't propagated to the query API yet.
        // verifyRegistrationCancelled polls the other direction (waits for
        // Status__c to actually become "Cancelled"), which is what this check needs.
        const isCancelled = await verifyRegistrationCancelled(registerData);
        if (isCancelled) {
          console.log(`✅ Cancellation confirmed for ${registerData.FirstName} ${registerData.LastName}`);
        } else {
          console.error(`❌ Cancellation not reflected — ${registerData.FirstName} ${registerData.LastName} is still "Registered" in Salesforce`);
        }
        expect(isCancelled, 'Registration was not reflected as Cancelled in Salesforce').toBe(true);

}

export async function clickPayButtonWithRetry(page: Page, register: summitRegistrationPage, attempts = 3) {
  // 2026-10 wizard redesign: Billing's card entry no longer ends in its own
  // "Pay $..." button — it now requires "Continue to Review" first, landing
  // on a separate Review step where Pay actually lives (confirmed live
  // 2026-10-14). Guarded rather than assumed, in case an env/flow still shows
  // the old single-step Billing-is-Payment layout.
  const continueToReview = page.locator("//button[normalize-space()='Continue to Review']");
  if (await continueToReview.isVisible().catch(() => false)) {
    await continueToReview.click();
    await page.waitForTimeout(1000);
  }

  await expect(register.payButton, 'Pay button never became enabled').toBeEnabled({ timeout: 15000 });

  // Stripe's old Card Element rendered its own billing Country/ZIP selects
  // inside the card iframe, auto-defaulting Country from the runner's network
  // geolocation rather than the test card itself — confirmed via a CI failure
  // (2026-09-30): local runs auto-select India (no ZIP required), CI runs
  // auto-select United States (ZIP required). Pinning it to United States
  // (matching the test card, 4242...) kept that deterministic everywhere.
  // The new unified Payment Element (2026-10 wizard redesign) doesn't render
  // either field at all (confirmed live 2026-10-14: zero matches) — only act
  // on them if they're actually there, for whichever env/flow still shows the
  // old Card Element.
  if (await register.billingCountry.isVisible().catch(() => false)) {
    await register.billingCountry.selectOption({ label: 'United States' });
    await register.postalCode.fill('02215');
  }

  for (let attempt = 1; attempt <= attempts; attempt++) {
    await register.payButton.click();

    const settled = await Promise.race([
      register.eventConfirmationMessage.waitFor({ state: 'visible', timeout: 10000 }).then(() => true),
      register.paymentDeclinedError.waitFor({ state: 'visible', timeout: 10000 }).then(() => true),
      register.cardExpiredBannerError.waitFor({ state: 'visible', timeout: 10000 }).then(() => true),
    ]).catch(() => false);

    if (settled) {
      return;
    }

    console.log(`Pay button click did not register (attempt ${attempt}/${attempts}) — retrying`);
  }

  throw new Error(`Pay button click did not register after ${attempts} attempts`);
}

// Discovers every required field currently visible on the active registration
// step and asserts each shows a "Complete this field." error. Covers the two
// required-field patterns used on the registration form:
//  - labeled inputs: <label>Field<abbr title="required">*</abbr></label>,
//    error rendered as a sibling div containing the label span + error text
//    (confirmed via summitRegistrationPage.firstNameError/lastNameError/emailError)
//  - combobox/button fields (e.g. guest "Relationship to registrant"):
//    marked via aria-required="true" on the button itself, error rendered
//    inside the enclosing lightning-combobox (confirmed via summit_5_GuestEvent.spec.ts)
export async function verifyAllRequiredFieldErrors(page: Page) {

  const requiredLabels = page.locator("//label[abbr[@title='required']]");
  const labelCount = await requiredLabels.count();
  let checked = 0;

  for (let i = 0; i < labelCount; i++) {
    const label = requiredLabels.nth(i);
    if (!(await label.isVisible())) continue;

    const fieldName = (await label.innerText()).replace('*', '').trim();
    const errorMsg = page.locator(
      `//div[span[text()='${fieldName}'] and normalize-space(text())='Complete this field.']`
    );

    await expect(errorMsg, `Missing "Complete this field." error for required field: ${fieldName}`)
      .toBeVisible();
    checked++;
  }

  const requiredButtons = page.locator("//button[@aria-required='true']");
  const buttonCount = await requiredButtons.count();

  for (let i = 0; i < buttonCount; i++) {
    const button = requiredButtons.nth(i);
    if (!(await button.isVisible())) continue;

    const ariaLabel = await button.getAttribute('aria-label');
    const errorMsg = page.locator(
      `//button[@aria-label='${ariaLabel}']/ancestor::lightning-combobox//div[normalize-space(text())='Complete this field.']`
    );

    await expect(errorMsg, `Missing "Complete this field." error for required combobox: ${ariaLabel}`)
      .toBeVisible();
    checked++;
  }

  expect(checked, 'No visible required fields were found on the page — locator may need updating')
    .toBeGreaterThan(0);
}

// Run INSTEAD OF openRegistrationForm for a Multi-Level event. Confirmed live
// 2026-10-28: clicking register.registerButton (the card's own "Register"
// link, present directly on a Multi-Level event's card — no "More Info" ->
// detail page hop) reliably bounces back to the bare events-home URL instead
// of landing on the actual registration page, while navigating the browser
// straight to that same link's href lands correctly every time. Root cause
// unconfirmed (client-side router quirk on a simulated click vs a real
// navigation) — reading the href and using page.goto() sidesteps it.
export async function openMultiLevelRegistrationForm(page: Page, register: summitRegistrationPage) {
  const href = await register.registerButton.getAttribute('href');
  if (!href) {
    throw new Error('Multi-Level event card has no "Register" link href — is Multi_Level_Registration_URL__c set?');
  }
  // [REG-022 / REG-004, confirmed live 2026-12-08] The card's own href
  // attribute renders as a ROOT-RELATIVE path on ueptest right now (e.g.
  // "/engage/events/multi-level-event-registration?eventId=..."), not the
  // absolute URL this function originally assumed — a bare page.goto(href)
  // throws "Protocol error (Page.navigate): Cannot navigate to invalid URL"
  // (Playwright requires either an absolute URL or a configured baseURL,
  // and this project sets neither). This was silently failing REG-004 too
  // (same symptom, reproduced independently) before this fix — resolving
  // the href against the page's own current URL keeps this working whether
  // the real attribute value is absolute or root-relative.
  const absoluteHref = new URL(href, page.url()).toString();
  await page.goto(absoluteHref);
  await register.multiLevelSelectEventsHeading.waitFor({ state: 'visible', timeout: 15000 });
}

// Checks one checkbox per instance title on a Multi-Level event's "Your
// Information" step (see multiLevelInstanceCheckbox's own comment for why
// matching is title-only, not the full dynamic date string).
export async function selectMultiLevelInstances(register: summitRegistrationPage, instanceTitles: string[]) {
  for (const title of instanceTitles) {
    await register.multiLevelInstanceCheckbox(title).check();
  }
}

// Run after selectMultiLevelInstances — fills the Multi-Level step's own
// First/Last/Email fields (no Phone field on this component, unlike the
// single-instance "Your Information" step — confirmed live 2026-10-28: none
// rendered regardless of event config) and clicks the dynamic "Register for N
// Events" submit button, then waits for the Tickets step to become active.
// Reuses register.ticketsStepActive — the registration-steps breadcrumb
// widget (Your Information/Tickets/Billing/Review/Confirmation) is the same
// shared component on both the single-instance and Multi-Level flows.
export async function completeMultiLevelYourInformationStep(register: summitRegistrationPage, registerData: any) {
  await register.multiLevelFirstName.fill(String(registerData.FirstName));
  await register.multiLevelLastName.fill(String(registerData.LastName));
  await register.multiLevelEmail.fill(String(registerData.Email));
  await register.multiLevelContinueButton.click();
  await register.ticketsStepActive.waitFor({ state: 'visible', timeout: 15000 });
}

// Run AFTER a Multi-Level registration completes payment. Unlike
// verifyRegistration (which expects exactly one "Registered" row per email),
// a Multi-Level registration creates one Summit_Events_Registration__c PER
// selected instance — confirmed live 2026-10-28: selecting 2 instances and
// completing payment produced exactly 2 "Registered" rows sharing a single
// Contact__c. Polls the same way verifyPersonAccountCreatedOrTagged does,
// since all rows flip from "Started" to "Registered" together once payment
// processing finishes.
export async function verifyMultiLevelRegistrationRecords(
  registerData: any,
  expectedInstanceCount: number
): Promise<boolean> {
  const email = registerData.Email.trim().toLowerCase();
  const accessToken = await getSFAccessToken();

  const query = `
    SELECT Id, Contact__c, Status__c
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}' AND Status__c = 'Registered'
    ORDER BY CreatedDate DESC
  `;

  let registrations: any[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    registrations = await runSOQL(query, accessToken);
    if (registrations.length >= expectedInstanceCount) break;
    if (attempt < MAX_ATTEMPTS) {
      await new Promise((res) => setTimeout(res, POLL_INTERVAL_MS));
    }
  }

  if (registrations.length !== expectedInstanceCount) {
    console.error(
      `❌ Expected ${expectedInstanceCount} "Registered" Summit_Events_Registration__c row(s) for ${email}, found ${registrations.length}`
    );
    return false;
  }

  const contactIds = new Set(registrations.map((r: any) => r.Contact__c));
  if (contactIds.size !== 1 || [...contactIds][0] == null) {
    console.error(`❌ Registration rows for ${email} don't all share one Contact__c: ${JSON.stringify([...contactIds])}`);
    return false;
  }

  console.log(`✅ ${expectedInstanceCount} "Registered" row(s) created for ${email}, all linked to Contact ${[...contactIds][0]}`);
  return true;
}

// [FILTER-012 / UEP-1010 (tracker ref UEP-1597)] Parses a "<MONTH> <YEAR>"
// list-view heading (any case) into a comparable {monthIndex, year} pair —
// the same parsing navigateCalendarToMonth already does inline above, pulled
// out and exported so a test can validate that Next/Previous month-paging
// lands on the exact adjacent month (not skipping or repeating one) without
// re-deriving the month-name table itself. Reuses this module's own private
// MONTH_NAMES constant (same array navigateCalendarToMonth uses).
export function parseMonthYearHeading(headingText: string): { monthIndex: number; year: number } {
  const [monthName, yearStr] = headingText.trim().toUpperCase().split(' ');
  const monthIndex = MONTH_NAMES.indexOf(monthName);
  const year = parseInt(yearStr, 10);

  if (monthIndex === -1 || Number.isNaN(year)) {
    throw new Error(`Could not parse month/year heading: "${headingText}"`);
  }

  return { monthIndex, year };
}
