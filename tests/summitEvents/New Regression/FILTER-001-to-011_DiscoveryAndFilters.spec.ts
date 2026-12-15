import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { tag, label } from 'allure-js-commons';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  getSummitRegistrationRows,
  applyCategoryFilter,
  usesNewFilterUI,
  parseMonthYearHeading,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import {
  ensureSummitEventReady,
  reactivateSummitEvent,
  markSummitEventDraft,
  checkSummitEventExists,
  createSummitEvent,
  createSummitEventInstance,
} from '../../../utils/summitHelpers/summitEventSetupHelper';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL, updateRecord } from '../../../utils/apiHelper';

// Consolidates FILTER-001 .. FILTER-011. Reuses the proven flows from
// UEP-SUMMIT-34/37/62/74/75. All category-checklist checks are scoped to the
// new Filter UI (ueptest/uepdevsum) — the only UI live in any reachable
// sandbox per usesNewFilterUI's own comment.
const testDataRows = getSummitRegistrationRows();
const freeEventData = testDataRows.find(row => row.Type?.trim() === 'FreeEvent')!;
const paidEventData = testDataRows.find(row => row.Type?.trim() === 'PaidEvent')!;
const alumniEventData = { EventName: 'Alumni Event', eventDisplayName: 'Alumni Event - Chess Competition' };
const categoryScenarios = [
  { eventData: alumniEventData, category: 'Young Alumni' },
  { eventData: freeEventData, category: 'Educational' },
  { eventData: paidEventData, category: 'Social' },
];

// ── Fixtures for UEP-1010/UEP-2614/UEP-2730 below. These are dedicated,
// hand-built events — not driven by a "Summit Event Creation" Excel row like
// the rest of this file — because each needs date windows or field values
// (a previous-month-spanning instance, a 2-months-out instance, rich-HTML
// description text, a migrated Location Type Override) that don't fit the
// shared Excel-row shape. ensureCustomSummitEventFixture below mirrors
// summitEventSetupHelper.ts's own create-or-reconcile pattern (never just
// create-if-missing — a stale date window left over from an earlier run
// would silently invalidate the very scenario a fixture exists to prove), but
// stays local to this file to avoid touching that shared module.
const LIST_VIEW_SPANNING_EVENT_NAME = 'List View Spanning Event Automation';
const LIST_VIEW_FUTURE_EVENT_NAME = 'List View Future Month Event Automation';
const RICH_TEXT_EVENT_NAME = 'Rich Text Listing Automation';
const RICH_TEXT_FALLBACK_EVENT_NAME = 'Rich Text Fallback Automation';
const EVENT_FORMAT_MIGRATION_EVENT_NAME = 'Event Format Migration Automation';

const RICH_TEXT_HTML =
  '<p>Join our <b>Advancement</b> team for an <i>exclusive</i> evening celebrating ' +
  '<u>outstanding</u> alumni achievement. <a href="https://www.bu.edu/alumni/">Learn more</a>.</p>';
const RICH_TEXT_FALLBACK_HTML =
  'Full event details: <b>doors open early</b> — arrive by 6pm for best seating.';

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDaysToDate(d: Date, days: number): Date {
  const result = new Date(d);
  result.setDate(result.getDate() + days);
  return result;
}

function lastDayOfMonth(year: number, monthIndex: number): Date {
  // Day 0 of the FOLLOWING month is the last day of monthIndex (JS Date
  // normalizes the month overflow correctly either direction).
  return new Date(year, monthIndex + 1, 0);
}

// A safe "not in the past, not stale" default date window for the custom
// fixtures below — distinct from (but numerically similar to) the Excel-row
// fixtures' own "+15 days / +1 month" default in summitEventSetupHelper.ts.
// Not reused directly since that function is private to that module; kept
// local here rather than exporting it just for this one file's use.
function defaultEventWindow(): { Start_Date__c: string; End_Date__c: string } {
  const start = addDaysToDate(new Date(), 15);
  const end = addDaysToDate(start, 30);
  return { Start_Date__c: isoDate(start), End_Date__c: isoDate(end) };
}

// Create-or-reconcile for one custom Summit_Events__c + its single instance.
// Always re-applies eventOverrides/instanceOverrides on an existing record
// too (not just on first creation) — every date these fixtures use is
// relative to "today", so a fixture left over from an earlier run must be
// refreshed every run or the scenario it exists to prove silently stops
// being true. Event fields are updated BEFORE instance fields on every call
// — confirmed live in SETUP-001: the org's validation rule requires an
// instance's Start/End window to already fall within its parent event's, so
// updating the instance first against a still-stale event window is rejected.
async function ensureCustomSummitEventFixture(
  name: string,
  eventOverrides: Record<string, any> = {},
  instanceOverrides: Record<string, any> = {}
): Promise<string> {
  const accessToken = await getSFAccessToken();
  const existing = await checkSummitEventExists(name);
  const defaultWindow = defaultEventWindow();
  const eventFields = { ...defaultWindow, ...eventOverrides };
  // Instance dates always get a fresh default too, not just on first
  // creation — a fixture whose instanceOverrides don't touch dates at all
  // (e.g. RICH_TEXT_EVENT_NAME, EVENT_FORMAT_MIGRATION_EVENT_NAME below)
  // would otherwise keep whatever Instance_Start_Date__c/Instance_End_Date__c
  // it got on its FIRST run forever — eventually drifting into the past and
  // failing verifyEventAvailabilityAndDate on every later run.
  const instanceFields = {
    Instance_Start_Date__c: defaultWindow.Start_Date__c,
    Instance_End_Date__c: defaultWindow.End_Date__c,
    ...instanceOverrides,
  };

  if (!existing) {
    const eventId = await createSummitEvent({
      Name: name,
      Event_Name__c: name,
      Filter_Category__c: 'Educational',
      Display_Optional_Donation__c: false,
      ...eventFields,
    });
    await createSummitEventInstance(eventId, { Instance_Title__c: name, ...instanceFields });
    return eventId;
  }

  const eventId = existing.Id;
  await updateRecord('Summit_Events__c', eventId, { Event_Status__c: 'Active', ...eventFields }, accessToken);

  const [instance] = await runSOQL(
    `SELECT Id FROM Summit_Events_Instance__c WHERE Event__c = '${eventId}' LIMIT 1`,
    accessToken
  );
  if (instance) {
    await updateRecord('Summit_Events_Instance__c', instance.Id, { Active_Status__c: 'Active', ...instanceFields }, accessToken);
  } else {
    await createSummitEventInstance(eventId, { Instance_Title__c: name, ...instanceFields });
  }
  return eventId;
}

test.describe('Discovery & Filters', () => {

  test.afterAll(async () => {
    for (const { eventData } of categoryScenarios) {
      await markSummitEventDraft(eventData?.EventName);
    }
  });

  test('Summit Events need to be created', async () => {
    for (const { eventData } of categoryScenarios) {
      await ensureSummitEventReady(eventData?.EventName);
    }
  });

  // ── JIRA STORY: UEP-1011 (Done) — Build summitEventsFilterBar LWC ──
  // Validation points covered in this scenario:
  //   1. No "Clear filter" control is visible when no filter is applied.
  //   2. Event cards render on the unfiltered initial load.
  // ────────────────────────────────────────────────────────
  test('[FILTER-001] No filters are applied on initial load', async ({ page }) => {
    const register = new summitRegistrationPage(page, freeEventData);

    await test.step('Load the event listing page with no filters applied', async () => {
      await reactivateSummitEvent(freeEventData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, register, freeEventData);
    });

    await test.step('No Clear filter control shows, and the unfiltered event list renders', async () => {
      await expect(register.clearFilterButton, 'Clear filter control should not be visible with no filter applied').not.toBeVisible();
      await expect(register.eventCard, `${freeEventData.EventName} should be visible on initial, unfiltered load`).toBeVisible();
    });
  });

  // ── JIRA STORY: UEP-1011 (Done) — Build summitEventsFilterBar LWC ──
  // Validation points covered in this scenario:
  //   1. Every configured Category option appears in the checklist when
  //      opened.
  // ────────────────────────────────────────────────────────
  //
  // [FILTER-001]'s "Clear becomes visible once one is applied" claim,
  // [FILTER-002] in full, and [FILTER-004]'s "selecting narrows results"
  // claim all share one root cause — see the KNOWN LIVE BUG test below.
  test('[FILTER-004] Each configured category option is displayed in the checklist', async ({ page }) => {
    test.skip(!usesNewFilterUI(), "Category checklist is only on the new Filter UI.");

    const register = new summitRegistrationPage(page, freeEventData);

    await test.step('Load the event listing page', async () => {
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await reactivateSummitEvent(freeEventData?.EventName);
      await verifyEventAvailabilityAndDate(page, register, freeEventData);
    });

    await test.step('Every configured Category option is listed in the checklist', async () => {
      await register.categoryFilterButton.click();
      for (const { category } of categoryScenarios) {
        await expect(register.categoryOption(category), `"${category}" should be visible in the checklist`).toBeVisible();
      }
      await register.categoryFilterButton.click();
    });
  });

  // ── JIRA STORY: UEP-1011 (Done) + UEP-190 (Done) — Filter Bar / Category Filter ──
  // Validation points covered in this scenario:
  //   1. [FILTER-002] Category button carries no "active" class and no count
  //      badge before any selection.
  //   2. [FILTER-001] Selecting a category makes the "Clear filter" control
  //      appear.
  //   3. [FILTER-002] Category button gets the "active" class and the count
  //      badge shows "1" after selecting one category.
  //   4. [FILTER-004] The matching event stays visible; non-matching events
  //      are hidden.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-001][FILTER-002][FILTER-004] RETRACTED 2026-11-12. A prior pass
  // (2026-11-05) filed this as a confirmed live bug — "clicking a Category
  // checklist option doesn't register at all" — using categoryOption(), which
  // targeted the checklist's visible <span> label. Confirmed live 2026-11-12
  // this was a TEST-LOCATOR defect, not a product defect: each option is a
  // <label class="se-fdrop-option"><input type="checkbox" value="..."><span>
  // ...</span></label>, and clicking the <span> does NOT toggle the wrapped
  // <input> (no badge, no active class, no narrowing) despite both living in
  // the same <label> — only a direct click on the <input> registers.
  // categoryOption()/schoolCollegeOption() now target the checkbox directly;
  // with that fix, this exact scenario passes cleanly. The false "regression"
  // read was a byproduct of the same mistake, not evidence category filtering
  // actually broke after UEP-SUMMIT-34/62/75 confirmed it working.
  test('[FILTER-001][FILTER-002][FILTER-004] Selecting a category filter option registers as applied (badge, active state, Clear control, narrowed results)', async ({ page }) => {
    const register = new summitRegistrationPage(page, freeEventData);

    await test.step('Load the event listing page with no filters applied', async () => {
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await reactivateSummitEvent(freeEventData?.EventName);
      await verifyEventAvailabilityAndDate(page, register, freeEventData);
    });

    await test.step('[FILTER-002] Category button carries no active class or badge before any selection', async () => {
      await expect(register.categoryFilterButtonElement, 'Category button should not carry the active class before any selection').not.toHaveClass(/se-fdrop-btn_active/);
      await expect(register.categoryFilterBadge, 'No count badge should be visible before any selection').not.toBeVisible();
    });

    await test.step('[FILTER-001][FILTER-002] Selecting a category applies it: Clear control appears, button goes active, badge shows 1', async () => {
      await applyCategoryFilter(register, 'Educational');
      await expect(register.clearFilterButton, '[FILTER-001] Clear filter control should appear once a filter is applied').toBeVisible();
      await expect(register.categoryFilterButtonElement, '[FILTER-002] Category button should carry the active class once a category is selected').toHaveClass(/se-fdrop-btn_active/);
      await expect(register.categoryFilterBadge, '[FILTER-002] Count badge should show 1 after selecting one category').toHaveText('1');
    });

    await test.step('[FILTER-004] Matching event stays visible; non-matching events are hidden', async () => {
      const otherScenarios = categoryScenarios.filter(s => s.category !== 'Educational');
      const otherRegisters = otherScenarios.map(s => new summitRegistrationPage(page, s.eventData));
      await expect(register.eventCard, '[FILTER-004] Matching event should still be visible').toBeVisible();
      for (let i = 0; i < otherRegisters.length; i++) {
        await expect(otherRegisters[i].eventCard, `[FILTER-004] ${otherScenarios[i].eventData?.EventName} should be hidden`).not.toBeVisible();
      }
    });
  });

  // ── JIRA STORY: UEP-1011 (Done) — Build summitEventsFilterBar LWC (keyword search) ──
  // Validation points covered in this scenario:
  //   1. A keyword matching one event shows that event and hides others.
  //   2. A keyword matching nothing shows the "no events found" message.
  //   3. Clearing the keyword restores the full list.
  // ──────────────────────────────────────────────────────────────
  test('[FILTER-003] Keyword search matches events and shows a message when nothing matches', async ({ page }) => {
    const register = new summitRegistrationPage(page, freeEventData);
    const otherRegister = new summitRegistrationPage(page, paidEventData);

    await reactivateSummitEvent(freeEventData?.EventName);
    await reactivateSummitEvent(paidEventData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await verifyEventAvailabilityAndDate(page, register, freeEventData);

    await test.step('Search a keyword matching one event', async () => {
      await register.keywordFilterInput.fill('Free');
      await page.waitForTimeout(1000);
      await expect(register.eventCard).toBeVisible();
      await expect(otherRegister.eventCard).not.toBeVisible();
    });

    await test.step('Search a keyword matching nothing', async () => {
      await register.keywordFilterInput.fill('zzznonexistenteventxyz123');
      await page.waitForTimeout(1000);
      await expect(register.noEventsFoundMessage).toBeVisible();
    });

    await test.step('Clear the keyword', async () => {
      await register.keywordFilterInput.fill('');
      await page.waitForTimeout(1000);
      await expect(register.eventCard).toBeVisible();
      await expect(otherRegister.eventCard).toBeVisible();
    });
  });

  // ── JIRA STORY: UEP-1011 (Done) + UEP-1009 (Done) — Filter Bar / summitEventsCalendar LWC ──
  // Validation points covered in this scenario:
  //   1. A Calendar-view toggle should exist and filter changes should
  //      update both List and Calendar views per UEP-1011's AC.
  //   CONFIRMED FAILING (live bug, story-only) — no Calendar-view toggle is
  //   reachable anywhere on the page, despite the Calendar LWC (UEP-1009)
  //   being built and actively maintained.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-005] KNOWN LIVE BUG, re-confirmed 2026-11-12 (first flagged
  // 2026-11-04, see OBSERVATIONS.txt). Cross-checked against Jira: UEP-1011's
  // own AC for this exact filter bar requires "Filter changes update the Event
  // List and Calendar views without a submit action," and UEP-1009 ("Build
  // summitEventsCalendar LWC," Done) requires a monthly grid with highlighted
  // event-days, click-to-register, and respecting active filters. The
  // Calendar component is real and under active maintenance (3 Calendar-
  // labeled bugs — UEP-2650/2401/2403 — fixed this cycle, per OBSERVATIONS.txt)
  // but no toggle or control to reach it exists anywhere on summitEventUrl;
  // only List view (with its own Previous/Next month paging, already covered
  // by LIST-001/002) is reachable.
  test('[FILTER-005] Switching between List and Calendar view retains or resets filters as per requirement', async ({ page }) => {
    test.fail(true, 'Org-side: no Calendar-view toggle exists anywhere on summitEventUrl, despite UEP-1011\'s AC requiring filter changes to update both the "Event List and Calendar views," and the Calendar LWC itself (UEP-1009) being built and under active maintenance (confirmed live 2026-11-12).');
    await tag('known-issue');
    await label('knownIssue', 'FILTER-005: no Calendar-view toggle reachable on summitEventUrl despite a built and actively-maintained Calendar LWC');

    await test.step('Known-broken: no Calendar-view toggle is reachable on the event listing page', async () => {
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const calendarToggle = page.getByRole('button', { name: /calendar/i })
        .or(page.getByRole('tab', { name: /calendar/i }))
        .or(page.getByText(/calendar view/i));
      await expect(calendarToggle, 'A Calendar-view toggle should exist per UEP-1011\'s AC').toBeVisible();
    });
  });

  // ── JIRA STORY: UEP-1316 (Done) — Admin-Defined Discovery Filter Fields ──
  // Validation points covered in this scenario:
  //   1. A filter option driven purely by the Event's own field value
  //      (College__c) appears automatically in the checklist, with no code
  //      change needed.
  //   2. Selecting that option correctly surfaces the matching event.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-006] Cross-checked against Jira: UEP-1316's QA sign-off
  // (Aishwarya Gourishetty, 2026-08-26) describes the admin-configuration
  // mechanism directly: "the filter options are driven by the data on the
  // Event. Filters can be configured while setting up Summit Events" — i.e.
  // there is no separate filter-field config screen; admins configure filter
  // options simply by setting field values on the Summit Event record itself.
  // Confirmed live 2026-11-12 via each checklist button's own data-field
  // attribute: School/College/Unit -> College__c, Category ->
  // Filter_Category__c, Region -> Region__c, Event Format -> Location_Type__c.
  // Uses "All Features Event Automation" (College__c = "College of General
  // Studies" — the same fixture/value DETAIL-002 already confirms is set).
  test('[FILTER-006] An admin-configured discovery filter field/value correctly narrows results for a registrant using it', async ({ page }) => {
    test.skip(!usesNewFilterUI(), 'New-UI-only filter checklist (School/College/Unit) not present on sptest\'s old pill+Apply UI.');

    const data = testDataRows.find(row => row.Type?.trim() === 'allEventFeatures')!;
    let register!: summitRegistrationPage;

    await test.step('Load the event listing page', async () => {
      await reactivateSummitEvent(data.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      register = new summitRegistrationPage(page, data);
      await verifyEventAvailabilityAndDate(page, register, data);
    });

    await test.step('The event\'s configured College__c value appears automatically as a School/College/Unit filter option', async () => {
      await register.schoolCollegeFilterButtonElement.click();
      await expect(register.schoolCollegeOption('College of General Studies'), 'The College__c value configured on this event via the admin Event Setup screen should appear automatically as a filter option, with no code change').toBeVisible();
    });

    await test.step('Selecting that option narrows the list to the matching event', async () => {
      await register.schoolCollegeOption('College of General Studies').click();
      await page.waitForTimeout(1500);
      await expect(register.eventCard, 'Selecting the matching School/College/Unit option should surface this event').toBeVisible();
    });

    await markSummitEventDraft(data.EventName);
  });

  // ── JIRA STORY: UEP-1315 (Done) — Apply Multiple Discovery Filters ──
  // Validation points covered in this scenario:
  //   1. Applying a Region filter narrows the unfiltered list.
  //   2. Adding a second filter type (School/College/Unit) on top narrows
  //      further or holds steady — never grows (AND logic across types).
  //   3. Clearing one filter individually (Region) leaves the other
  //      (School/College/Unit) still applied.
  //   4. "Clear all" resets every filter and restores the full list.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-007] Cross-checked against Jira: UEP-1315's QA sign-off
  // (Aishwarya Gourishetty, 2026-08-26) confirmed "Registrants can apply up to
  // 3 filters simultaneously... filters can be cleared individually or all at
  // once... Combining multiple filters returns results that meet all applied
  // criteria." Built using Region + School/College/Unit, which both exercise
  // the real cross-filter-type AND logic this story's AC describes.
  test('[FILTER-007] Combining multiple discovery filters narrows to only events matching every filter; individual-clear and clear-all behave correctly', async ({ page }) => {
    test.skip(!usesNewFilterUI(), 'New-UI-only filter checklists (Region, School/College/Unit) not present on sptest\'s old pill+Apply UI.');

    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(1500);
    const register = new summitRegistrationPage(page, { EventName: '' });
    const baselineCount = await register.allEventCards.count();
    let afterRegionOnly = 0;

    await test.step('Applying Region narrows the unfiltered list', async () => {
      await register.regionFilterButtonElement.click();
      await register.regionOption('New England').click();
      await page.waitForTimeout(1500);
      afterRegionOnly = await register.allEventCards.count();
      expect(afterRegionOnly, 'Region filter should narrow the unfiltered list').toBeLessThan(baselineCount);
    });

    await test.step('Adding School/College/Unit on top narrows further or holds steady, never grows (AND logic)', async () => {
      await register.schoolCollegeFilterButtonElement.click();
      await register.schoolCollegeOption('Questrom School of Business').click();
      await page.waitForTimeout(1500);
      const combined = await register.allEventCards.count();
      expect(combined, 'Combining two filter types should never show MORE events than Region alone').toBeLessThanOrEqual(afterRegionOnly);

      // Confirmed live 2026-11-12: selecting a School/College/Unit checkbox
      // does NOT auto-collapse its panel (same "stays open for more picks"
      // behavior as Category) - close it explicitly so its backdrop doesn't
      // intercept the Region/Clear clicks in the steps below.
      await register.schoolCollegeFilterButtonElement.click();
      await expect(register.schoolCollegeFilterButtonElement, 'Panel should now be closed').toHaveAttribute('aria-expanded', 'false');
    });

    await test.step('Clearing Region individually leaves School/College/Unit applied', async () => {
      await register.regionFilterButtonElement.click();
      await register.regionOption('All').click();
      await page.waitForTimeout(1500);
      await expect(register.regionFilterButtonElement, 'Region should read back to ALL').toHaveText(/REGION:\s*ALL/i);
      await expect(register.schoolCollegeFilterBadge, 'School/College/Unit selection should remain after clearing Region alone').toHaveText('1');
    });

    await test.step('Clear all filters resets everything', async () => {
      await register.clearFilterButton.click();
      await page.waitForTimeout(1500);
      await expect(register.allEventCards, 'Clear Filters should restore the full unfiltered list').toHaveCount(baselineCount);
    });
  });

  // ── JIRA STORY: UEP-1319 (Done) — Apply Filters to List View Lightning Component ──
  // Validation points: NOT AUTOMATED. This is admin/Experience-Builder-level
  // component configuration, a different surface from the public filter bar
  // (already covered by FILTER-001-007/009-011) — needs a BA/dev walkthrough
  // of the component's own design-time properties before it's buildable.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-008] Cross-checked against Jira: UEP-1319 is about an admin/Event
  // Manager scoping a List View Lightning Component or feed to a fixed set of
  // filter criteria (e.g. "only Career & Professional, Online events" per
  // Tess Walsh's own comment) at the page-builder/component-property level —
  // a genuinely different admin surface from both the public filter bar
  // (FILTER-001-007/009-011) and the Event record's own field values that
  // drive it (FILTER-006, confirmed via data-field above). QA's own sign-off
  // (Tess Walsh, 2026-10-19) just says "Filtering on listing page works as
  // expected," without describing a distinct config screen — suggesting this
  // story may already be effectively covered by FILTER-001-011 rather than
  // needing a wholly separate build, but confirming that needs a BA/dev
  // walkthrough of wherever the List View Lightning Component's own
  // design-time properties are set (Experience Builder page/component
  // config), which this suite has no access path to yet.
  test('[FILTER-008] A filter configuration set on the Event Discovery List View Lightning Component limits displayed events to the configured criteria', async () => {
    test.skip(true, 'UEP-1319 (Done) is admin/Experience-Builder-level List View Lightning Component configuration, not the public filter bar or the Event record\'s own fields (both already covered by FILTER-001-007/009-011) — needs a BA/dev walkthrough of the component\'s own design-time properties before this is buildable.');
  });

  // ── JIRA STORY: UEP-900 (Done) + UEP-901 (Done) — Region/Area Filter + School/College/Unit Filter ──
  // Validation points covered in this scenario:
  //   1. Selecting a Region narrows the unfiltered list; resetting to "All"
  //      restores the full list.
  //   2. UEP-901's specified School/College/Unit option list is present.
  //   3. Selecting a School/College/Unit option narrows the unfiltered list.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-009] Cross-checked against Jira: UEP-900 (Region/Area) and
  // UEP-901 (School/College/Unit) both describe the public-facing "Event Home
  // Page" — the PRIOR pass through this suite assumed that was a separate,
  // inaccessible page from summitEventUrl. Confirmed live 2026-11-12 this
  // assumption was wrong: summitEventUrl itself already hosts both filters
  // (data-field="Region__c" and data-field="College__c" respectively,
  // confirmed via the rendered HTML), with the exact option lists both
  // stories specify — UEP-901's 17-item School/College/Unit list matches
  // verbatim, and UEP-900's Region values (All/Mid-Atlantic/Mid-West/
  // New England/Southern/Western/International/Other) match verbatim too.
  test('[FILTER-009] Region and Area filters, and School/College/Unit filter, narrow the public event list by location/affiliation', async ({ page }) => {
    test.skip(!usesNewFilterUI(), 'New-UI-only filter checklists (Region, School/College/Unit) not present on sptest\'s old pill+Apply UI.');

    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(1500);
    const register = new summitRegistrationPage(page, { EventName: '' });
    const baselineCount = await register.allEventCards.count();

    await test.step('Region narrows the list and resets back to the full list', async () => {
      await register.regionFilterButtonElement.click();
      await register.regionOption('New England').click();
      await page.waitForTimeout(1500);
      await expect(register.allEventCards, 'Selecting a Region should narrow the unfiltered list').not.toHaveCount(baselineCount);

      await register.regionFilterButtonElement.click();
      await register.regionOption('All').click();
      await page.waitForTimeout(1500);
      await expect(register.allEventCards, 'Resetting Region to All should restore the full list').toHaveCount(baselineCount);
    });

    await test.step('School/College/Unit narrows the list', async () => {
      await register.schoolCollegeFilterButtonElement.click();
      await expect(register.schoolCollegeOption('College of General Studies'), 'UEP-901\'s specified school/college list should be present').toBeVisible();
      await register.schoolCollegeOption('College of General Studies').click();
      await page.waitForTimeout(1500);
      await expect(register.allEventCards, 'Selecting a School/College/Unit option should narrow the unfiltered list').not.toHaveCount(baselineCount);
    });
  });

  // ── JIRA STORY: UEP-908 (Done) — Apply and Clear Filters ──
  // Validation points covered in this scenario:
  //   1. Selecting a filter (Region) narrows the list immediately, with no
  //      separate "Apply" step (accepted as-built deviation from the literal
  //      AC — confirmed via the story's own comment thread).
  //   2. The "Clear filter" control appears once a filter is applied.
  //   3. "Clear Filters" restores the full unfiltered list and resets Region
  //      back to "All".
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-010] Cross-checked against Jira: UEP-908's AC as WRITTEN requires
  // a separate "Apply" action ("Selecting a filter value does not change the
  // event listing until the constituent applies the filters"). Its own
  // comment thread shows this was deliberately NOT built that way: Deborah
  // Block-Schwenk (2026-08-24) noted "There is no apply button, filters are
  // applied automatically," and Joseph Short's resolution (2026-09-14)
  // confirms "The AC are built as scoped" — i.e. auto-apply-on-selection is
  // the accepted, as-built behavior, not a bug (same pattern as DETAIL-003's
  // accepted link-only map). Day/Date (UEP-2006) is explicitly out of scope
  // per UEP-908's own description, so it isn't asserted here.
  test('[FILTER-010] Selecting a filter applies it immediately (accepted as-built, no separate Apply step), and Clear Filters resets everything to default', async ({ page }) => {
    test.skip(!usesNewFilterUI(), 'New-UI-only filter checklists not present on sptest\'s old pill+Apply UI.');

    const register = new summitRegistrationPage(page, { EventName: '' });
    let baselineCount!: number;

    await test.step('Load the event listing page and record the unfiltered baseline count', async () => {
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(1500);
      baselineCount = await register.allEventCards.count();
    });

    await test.step('Selecting a Region filters the list immediately, with no separate Apply step', async () => {
      await register.regionFilterButtonElement.click();
      await register.regionOption('New England').click();
      // No Apply click anywhere above - per UEP-908's accepted as-built behavior.
      await page.waitForTimeout(1500);
      await expect(register.allEventCards, 'Selecting Region should narrow the list immediately with no separate Apply step').not.toHaveCount(baselineCount);
      await expect(register.clearFilterButton, 'Clear control should appear once a filter is applied').toBeVisible();
    });

    await test.step('Clear Filters restores the full unfiltered list and resets Region to ALL', async () => {
      await register.clearFilterButton.click();
      await page.waitForTimeout(1500);
      await expect(register.allEventCards, 'Clear Filters should restore the full unfiltered list').toHaveCount(baselineCount);
      await expect(register.regionFilterButtonElement, 'Region should read back to ALL after Clear Filters').toHaveText(/REGION:\s*ALL/i);
    });
  });

  // ── JIRA STORY: UEP-2263 (Done) — Expand and Collapse Filter Panel ──
  // Validation points covered in this scenario:
  //   1. All filter groups (School/College/Unit, Category, Region) are
  //      collapsed (aria-expanded="false") by default.
  //   2. Expanding one group does not expand the others.
  //   3. Selecting a value keeps that panel open and narrows the listing.
  //   4. Collapsing the group afterward (explicit click) keeps the
  //      selection and the filtered listing intact.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-011] Cross-checked against Jira: UEP-2263 ("Event Home Page:
  // Expand and Collapse Filter Panel") — again wrongly assumed in the prior
  // pass to be a separate inaccessible page. Confirmed live 2026-11-12 these
  // are the same filter groups already on summitEventUrl (School/College/
  // Unit, Category, Region, Event Format), each independently
  // aria-expanded="false" by default, matching UEP-2263's AC exactly.
  test('[FILTER-011] All filter groups load collapsed by default; expand/select/collapse preserves the selection', async ({ page }) => {
    test.skip(!usesNewFilterUI(), 'New-UI-only filter checklists not present on sptest\'s old pill+Apply UI.');

    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(1500);
    const register = new summitRegistrationPage(page, { EventName: '' });

    await test.step('All filter groups are collapsed by default', async () => {
      await expect(register.schoolCollegeFilterButtonElement).toHaveAttribute('aria-expanded', 'false');
      await expect(register.categoryFilterButtonElement).toHaveAttribute('aria-expanded', 'false');
      await expect(register.regionFilterButtonElement).toHaveAttribute('aria-expanded', 'false');
    });

    await test.step('Expanding one group does not expand the others', async () => {
      await register.schoolCollegeFilterButtonElement.click();
      await expect(register.schoolCollegeFilterButtonElement).toHaveAttribute('aria-expanded', 'true');
      await expect(register.categoryFilterButtonElement).toHaveAttribute('aria-expanded', 'false');
      await expect(register.regionFilterButtonElement).toHaveAttribute('aria-expanded', 'false');
    });

    // Confirmed live 2026-11-12 (using the real checkbox, not the inert
    // label span): selecting an option does NOT auto-collapse the panel -
    // it stays open, same "convenient for picking more than one" behavior as
    // Category. Collapsing is its own explicit action (clicking the filter
    // button again), which is what UEP-2263's AC actually describes.
    let filteredCount = 0;
    await test.step('Selecting a value keeps the panel open and narrows the listing', async () => {
      await register.schoolCollegeOption('College of General Studies').click();
      await page.waitForTimeout(1500);

      await expect(register.schoolCollegeFilterButtonElement, 'Selecting an option should not close this panel').toHaveAttribute('aria-expanded', 'true');
      await expect(register.schoolCollegeFilterBadge, 'Badge should show the selection').toHaveText('1');
      filteredCount = await register.allEventCards.count();
      expect(filteredCount, 'The listing should be narrowed by the selection').toBeGreaterThan(0);
    });

    await test.step('Collapsing the group afterward keeps the selection and the filtered listing', async () => {
      await register.schoolCollegeFilterButtonElement.click();
      await expect(register.schoolCollegeFilterButtonElement, 'Explicit click should now collapse the panel').toHaveAttribute('aria-expanded', 'false');
      await expect(register.schoolCollegeFilterBadge, 'Collapsing should not clear the selection').toHaveText('1');
      await expect(register.allEventCards, 'Collapsing should not change the filtered listing').toHaveCount(filteredCount);
    });
  });

  // ── Cleanup + setup for the dedicated custom fixtures used by
  // [FILTER-012]-[FILTER-016] below (UEP-1010/UEP-2614/UEP-2730) — kept as
  // its own afterAll/setup pair rather than folded into the existing
  // categoryScenarios ones above, since none of these fixtures are part of
  // that Excel-driven set. ──────────────────────────────────────────────
  test.afterAll(async () => {
    await markSummitEventDraft(LIST_VIEW_SPANNING_EVENT_NAME);
    await markSummitEventDraft(LIST_VIEW_FUTURE_EVENT_NAME);
    await markSummitEventDraft(RICH_TEXT_EVENT_NAME);
    await markSummitEventDraft(RICH_TEXT_FALLBACK_EVENT_NAME);
    await markSummitEventDraft(EVENT_FORMAT_MIGRATION_EVENT_NAME);
  });

  test('List View / Rich Text / Event Format fixtures need to be created', async () => {
    test.setTimeout(120000);
    const now = new Date();

    // UEP-1010 Bug 1: an instance that started last month and is still
    // ongoing into this month (Instance_Start_Date__c previous month,
    // Instance_End_Date__c current month) — the parent event's own window is
    // padded 5 days before/10 days after so the "Instance window must fall
    // within the parent Event's window" validation rule (confirmed live in
    // SETUP-001) isn't what's under test here.
    const spanInstanceStart = new Date(now.getFullYear(), now.getMonth() - 1, 20);
    const spanInstanceEnd = lastDayOfMonth(now.getFullYear(), now.getMonth());
    await ensureCustomSummitEventFixture(
      LIST_VIEW_SPANNING_EVENT_NAME,
      { Start_Date__c: isoDate(addDaysToDate(spanInstanceStart, -5)), End_Date__c: isoDate(addDaysToDate(spanInstanceEnd, 10)) },
      { Instance_Start_Date__c: isoDate(spanInstanceStart), Instance_End_Date__c: isoDate(spanInstanceEnd) }
    );

    // UEP-1010 Bug 2: an instance 2 months out, reachable only by paging
    // forward twice from the default/current month.
    const futureInstanceStart = new Date(now.getFullYear(), now.getMonth() + 2, 10);
    const futureInstanceEnd = new Date(now.getFullYear(), now.getMonth() + 2, 20);
    await ensureCustomSummitEventFixture(
      LIST_VIEW_FUTURE_EVENT_NAME,
      { Start_Date__c: isoDate(addDaysToDate(futureInstanceStart, -5)), End_Date__c: isoDate(addDaysToDate(futureInstanceEnd, 10)) },
      { Instance_Start_Date__c: isoDate(futureInstanceStart), Instance_End_Date__c: isoDate(futureInstanceEnd) }
    );

    // UEP-2614: rich-HTML Short Listing Description fixture (non-blank, so
    // buildSummitEventFields' own "skip blank values" merge logic doesn't
    // apply — this goes straight through as an eventOverride).
    await ensureCustomSummitEventFixture(RICH_TEXT_EVENT_NAME, { Event_Short_Listing_Description__c: RICH_TEXT_HTML });

    // UEP-2614 fallback fixture: Event_Short_Listing_Description__c must be
    // genuinely BLANK, not just omitted — buildSummitEventFields/
    // ensureCustomSummitEventFixture's own eventOverrides merge SKIPS
    // '' / null / undefined values (same guard summitEventSetupHelper.ts's
    // buildSummitEventFields uses), so passing '' as an override is silently
    // a no-op there. Ensure the fixture first, then blank the field (and set
    // a tag-bearing full description to fall back to) via a direct
    // updateRecord call, which (unlike the builder's merge) really can clear
    // a field.
    const fallbackEventId = await ensureCustomSummitEventFixture(RICH_TEXT_FALLBACK_EVENT_NAME);
    const accessToken = await getSFAccessToken();
    await updateRecord(
      'Summit_Events__c',
      fallbackEventId,
      { Event_Short_Listing_Description__c: null, Event_description__c: RICH_TEXT_FALLBACK_HTML },
      accessToken
    );

    // UEP-2730: a "migrated" instance — Location_Type_Override__c isn't in
    // createSummitEventInstance's own INSTANCE_FIELD_NAMES whitelist
    // (summitEventSetupHelper.ts), so passing it through that helper's row
    // argument would be silently dropped (the same class of bug caught in
    // the PAY-004/007 pass — a column the create path quietly ignores). Set
    // it directly via updateRecord instead, simulating UEP-2730's
    // post-migration state: an instance whose override was converted from
    // the now-retired On-Site/Off-Campus to the new "In Person".
    const eventFormatEventId = await ensureCustomSummitEventFixture(EVENT_FORMAT_MIGRATION_EVENT_NAME, { Location_Type__c: 'In Person' });
    const [eventFormatInstance] = await runSOQL(
      `SELECT Id FROM Summit_Events_Instance__c WHERE Event__c = '${eventFormatEventId}' LIMIT 1`,
      accessToken
    );
    expect(eventFormatInstance, `No instance found for "${EVENT_FORMAT_MIGRATION_EVENT_NAME}"`).toBeTruthy();
    await updateRecord('Summit_Events_Instance__c', eventFormatInstance.Id, { Location_Type_Override__c: 'In Person' }, accessToken);
  });

  // ── JIRA STORY: UEP-1010 (Done) — "Inconsistent Event Display Behavior in
  // ListView" ──
  // Validation points covered in this scenario:
  //   1. An event that started last month and is still ongoing into this
  //      month appears in the current month's list with no navigation.
  //   2. An event scheduled for a future month becomes visible once the
  //      calendar is paged forward to that month.
  //   3. Next moves exactly one month forward; Previous moves exactly one
  //      month back — neither skips.
  //   4. Alternating Next/Previous repeatedly stays exactly one month per
  //      click, checked at every step, not just the net result.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-012] Cross-checked against Jira: the tracker's own row for this
  // case cites "UEP-1597" as its story key, but UEP-1597 is not this story —
  // the Jira issue that actually matches this case's 3-bug description
  // ("Ongoing Events Across Months Are Not Displayed", "Future Month Events
  // Are Not Visible", "Next and Previous Buttons Are Not Working as
  // Expected", all in List View) is UEP-1010, Type=Bug, Status=Done. Same
  // class of stale tracker reference as PAY-004's real story turning out to
  // be UEP-232. Note: the pre-existing LIST-001-to-002_ListAndCalendarView.
  // spec.ts file (a different agent's file, not touched here) already cites
  // "UEP-1010" for an unrelated Story ("Build summitEventsEventList LWC") —
  // that attribution looks like the same kind of mislabeling, since a Jira
  // issue can't carry two different summaries/types; flagging for the user
  // to reconcile rather than editing that file. LIST-002's own Next/Previous
  // check only confirms the net round-trip returns to the start month; the
  // checks here are stricter — every individual click's delta is asserted,
  // which is what actually catches UEP-1010's Bug 3 ("sometimes skips to the
  // month before the previous month").
  test('[FILTER-012] List view shows ongoing and future-month events correctly, and Next/Previous paging moves exactly one month per click', async ({ page }) => {
    test.setTimeout(90000);
    await reactivateSummitEvent(LIST_VIEW_SPANNING_EVENT_NAME);
    await reactivateSummitEvent(LIST_VIEW_FUTURE_EVENT_NAME);

    await test.step('[Bug 1] An event that started last month and is still ongoing appears in the current month\'s list, no navigation needed', async () => {
      const register = new summitRegistrationPage(page, { EventName: LIST_VIEW_SPANNING_EVENT_NAME });
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await expect(
        register.eventCard,
        `"${LIST_VIEW_SPANNING_EVENT_NAME}" (started last month, still ongoing) should be visible on the current month's default, unnavigated list`
      ).toBeVisible({ timeout: 20000 });
    });

    await test.step('[Bug 2] An event in a future month is visible once navigated forward to that month', async () => {
      const register = new summitRegistrationPage(page, { EventName: LIST_VIEW_FUTURE_EVENT_NAME });
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, register, { EventName: LIST_VIEW_FUTURE_EVENT_NAME });
      await expect(register.eventCard, `"${LIST_VIEW_FUTURE_EVENT_NAME}" should be visible after paging to its future month`).toBeVisible();
    });

    await test.step('[Bug 3] Next moves exactly one month forward; Previous moves exactly one month back', async () => {
      const register = new summitRegistrationPage(page, { EventName: '' });
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const start = parseMonthYearHeading(await register.monthYearHeading.innerText());

      await register.nextMonthButton.click();
      await page.waitForTimeout(1000);
      const afterNext = parseMonthYearHeading(await register.monthYearHeading.innerText());
      expect(
        (afterNext.year - start.year) * 12 + (afterNext.monthIndex - start.monthIndex),
        'Next should move forward by exactly 1 month, never skip'
      ).toBe(1);

      await register.previousMonthButton.click();
      await page.waitForTimeout(1000);
      const backToStart = parseMonthYearHeading(await register.monthYearHeading.innerText());
      expect(backToStart, 'Previous should return exactly to the starting month').toEqual(start);

      await register.previousMonthButton.click();
      await page.waitForTimeout(1000);
      const afterPrevious = parseMonthYearHeading(await register.monthYearHeading.innerText());
      expect(
        (start.year - afterPrevious.year) * 12 + (start.monthIndex - afterPrevious.monthIndex),
        'Previous should move back by exactly 1 month, never skip (e.g. Sept -> Aug, not July)'
      ).toBe(1);
    });

    await test.step('[Edge] Alternating Next/Previous repeatedly stays consistently one month per click', async () => {
      const register = new summitRegistrationPage(page, { EventName: '' });
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      let current = parseMonthYearHeading(await register.monthYearHeading.innerText());
      const sequence: Array<'next' | 'previous'> = ['next', 'next', 'previous', 'next', 'previous', 'previous'];

      for (const direction of sequence) {
        const before = current;
        if (direction === 'next') {
          await register.nextMonthButton.click();
        } else {
          await register.previousMonthButton.click();
        }
        await page.waitForTimeout(1000);
        current = parseMonthYearHeading(await register.monthYearHeading.innerText());
        const delta = (current.year - before.year) * 12 + (current.monthIndex - before.monthIndex);
        const expectedDelta = direction === 'next' ? 1 : -1;
        expect(delta, `Clicking "${direction}" should move exactly 1 month (expected delta ${expectedDelta}, got ${delta})`).toBe(expectedDelta);
      }
    });
  });

  // ── JIRA STORY: UEP-2614 (Done) — "Allow italics and bold in the Event
  // Short Listing Description - Advancement" ──
  // Validation points covered in this scenario:
  //   1. Bold/italic/underline/link entered and saved render as real
  //      formatting on the public card, not literal tag characters.
  //   2. An event with no formatting still displays normally (no
  //      regression).
  //   3. Clicking the rendered link opens the correct target page.
  //   4. A card falling back to the full event description shows no raw
  //      HTML tags either.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-013] Per UEP-2614's own "Scope [DECIDED]" note, the fix is two
  // changes done together — the field itself becomes rich text, AND the
  // event card is updated to render that formatting — "the field change on
  // its own would put raw code like '<i>' on the public cards." Scenario 1's
  // assertion checks for exactly that failure mode (a literal "<i>"/"<b>"
  // substring in the rendered text) in case only half the fix shipped.
  test('[FILTER-013] Bold/italic/underline/link formatting in the Event Short Listing Description renders correctly on the public event card', async ({ page }) => {
    test.setTimeout(90000);
    await reactivateSummitEvent(RICH_TEXT_EVENT_NAME);
    await reactivateSummitEvent(RICH_TEXT_FALLBACK_EVENT_NAME);
    await reactivateSummitEvent(freeEventData?.EventName);

    await test.step('Bold/italic/underline/link entered and saved render as real formatting, not raw tags', async () => {
      const register = new summitRegistrationPage(page, { EventName: RICH_TEXT_EVENT_NAME });
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, register, { EventName: RICH_TEXT_EVENT_NAME });

      const descriptionHtml = await register.description.innerHTML();
      expect(descriptionHtml, 'Description should render a real <b>/<strong> element, not literal "<b>" text').toMatch(/<(b|strong)[ >]/i);
      expect(descriptionHtml, 'Description should render a real <i>/<em> element').toMatch(/<(i|em)[ >]/i);
      expect(descriptionHtml, 'Description should render a real <u> element').toMatch(/<u[ >]/i);
      expect(descriptionHtml, 'Description should render a real <a> link element').toMatch(/<a[ >]/i);

      const descriptionText = await register.description.innerText();
      expect(descriptionText, 'Rendered description text should not show literal raw HTML tag characters').not.toMatch(/<[a-z][\s\S]*>/i);
    });

    await test.step('An event with no formatting still displays normally, no regression', async () => {
      const plainRegister = new summitRegistrationPage(page, freeEventData);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, plainRegister, freeEventData);

      await expect(plainRegister.description, 'A plain-text description should still render normally').toBeVisible();
      const plainText = await plainRegister.description.innerText();
      expect(plainText.trim().length, 'Plain description should have real text content').toBeGreaterThan(0);
    });

    await test.step('Clicking the rendered link opens the correct target page', async () => {
      const register = new summitRegistrationPage(page, { EventName: RICH_TEXT_EVENT_NAME });
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, register, { EventName: RICH_TEXT_EVENT_NAME });

      const link = register.description.locator('a');
      await expect(link, 'Description should render a clickable link').toBeVisible();

      const [popup] = await Promise.all([
        page.waitForEvent('popup', { timeout: 5000 }).catch(() => null),
        link.click(),
      ]);
      const targetPage = popup ?? page;
      await targetPage.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
      expect(targetPage.url(), 'Clicking the link should navigate to its configured href').toContain('bu.edu');
      if (popup) await popup.close();
    });

    await test.step('A card falling back to the full event description shows no raw HTML tags', async () => {
      const fallbackRegister = new summitRegistrationPage(page, { EventName: RICH_TEXT_FALLBACK_EVENT_NAME });
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      await verifyEventAvailabilityAndDate(page, fallbackRegister, { EventName: RICH_TEXT_FALLBACK_EVENT_NAME });

      const fallbackText = await fallbackRegister.description.innerText().catch(() => '');
      expect(fallbackText, 'Whatever description text the card falls back to must not show literal raw HTML tag syntax').not.toMatch(/<[a-z][\s\S]*>/i);
    });
  });

  // ── JIRA STORY: UEP-2426 (Done) — "Summit Event Field and Filter
  // Adjustments from UAT - Advancement" ──
  // Validation points covered in this scenario:
  //   1. The Area filter no longer appears anywhere on the public event
  //      registration page.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-014] This is one piece of a multi-part UAT-fixes story (the rest
  // of UEP-2426's scenarios went to a sibling SETUP-00x file built by a
  // different agent) — only the Area-filter-removed claim is asserted here.
  // No "Area" filter button/locator exists anywhere in summitRegistrationPage.ts
  // (only Region, School/College/Unit, Category, Event Format) — consistent
  // with Area having been intentionally dropped, not simply unbuilt.
  test('[FILTER-014] The Area filter no longer appears on the public event registration page', async ({ page }) => {
    await test.step('No Area filter button renders anywhere on the event listing page', async () => {
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      const areaFilterButton = page.locator("//button[@title='Area']")
        .or(page.getByRole('button', { name: /^area\s*:/i }));
      await expect(areaFilterButton, 'Area filter should not appear on the public event registration page (still-open gap per UEP-2426)').toHaveCount(0);
    });
  });

  // ── JIRA STORY: UEP-2576 (Done) — "Event Record Category - Advancement" ──
  // Validation points covered in this scenario:
  //   1. Selecting multiple Category checklist options returns events
  //      matching ANY of them (OR within Category) — not just the
  //      intersection.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-015] Distinct from FILTER-007's "AND logic ACROSS filter types"
  // (Region + School/College/Unit both applied narrows further) — this is OR
  // logic WITHIN the same Category filter, per UEP-2576's "assign one or more
  // categories... filter the event listing to find events that interest
  // them." Reuses the same 3 categorized fixtures (Young Alumni/Educational/
  // Social) the existing FILTER-001/002/004 test already sets up.
  test('[FILTER-015] Selecting multiple Category options returns events matching ANY of the selected categories', async ({ page }) => {
    test.skip(!usesNewFilterUI(), 'New-UI-only Category checklist not present on sptest\'s old pill+Apply UI.');

    let educationalRegister!: summitRegistrationPage;
    let socialRegister!: summitRegistrationPage;
    let alumniRegister!: summitRegistrationPage;

    await test.step('Load the event listing page with the Educational/Social/Young Alumni fixtures active', async () => {
      await reactivateSummitEvent(freeEventData?.EventName);
      await reactivateSummitEvent(paidEventData?.EventName);
      await reactivateSummitEvent(alumniEventData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      educationalRegister = new summitRegistrationPage(page, freeEventData); // Educational
      socialRegister = new summitRegistrationPage(page, paidEventData); // Social
      alumniRegister = new summitRegistrationPage(page, alumniEventData); // Young Alumni - NOT selected
      await verifyEventAvailabilityAndDate(page, educationalRegister, freeEventData);
    });

    await test.step('Selecting Educational + Social returns events matching EITHER category (OR, not AND)', async () => {
      await educationalRegister.categoryFilterButton.click();
      await educationalRegister.categoryOption('Educational').click();
      await educationalRegister.categoryOption('Social').click();
      await page.waitForTimeout(1500);

      await expect(educationalRegister.eventCard, 'Event matching the first selected category should be visible').toBeVisible();
      await expect(socialRegister.eventCard, 'Event matching the second selected category should ALSO be visible (OR, not AND, within Category)').toBeVisible();
      await expect(alumniRegister.eventCard, 'Event matching NEITHER selected category should remain hidden').not.toBeVisible();
    });
  });

  // ── JIRA STORY: UEP-2730 (Done) — "Instance Location Type Override
  // Picklist Doesn't Match the Event Format Values" ──
  // Validation points covered in this scenario:
  //   1. An instance whose Location Type Override was migrated to "In
  //      Person" (the fix's new active value, replacing the retired
  //      On-Site/Off-Campus) is correctly returned by the public Event
  //      Format filter under that new value.
  // ──────────────────────────────────────────────────────────────
  //
  // [FILTER-016] Can't recreate a migrated instance by literally saving
  // Location_Type_Override__c='On-Site' first (the whole point of this fix is
  // that value is now INACTIVE on a restricted picklist — the exact insert
  // UEP-2730 says breaks the UEP-188 Apex test). Simulates the POST-migration
  // state directly instead: an instance whose override is already "In
  // Person", proving the filter's own event-field/override pairing
  // (`instanceOverrideFor()` per UEP-2730's own impact assessment) correctly
  // surfaces it — which is what was broken before this fix (those instances
  // were previously unfindable under any Event Format option at all).
  // eventFormatFilterButtonElement/eventFormatOption() are new locators added
  // to summitRegistrationPage.ts for this case — nothing for the Event Format
  // filter existed there before (see that file's own comments on them for why
  // eventFormatOption() matches either a checkbox-checklist or button-list
  // markup; which one this filter actually uses wasn't confirmed live).
  test('[FILTER-016] Event Format filter correctly returns a migrated instance (Location Type Override = In Person) under its new value', async ({ page }) => {
    test.skip(!usesNewFilterUI(), 'New-UI-only filter checklists not present on sptest\'s old pill+Apply UI.');

    let register!: summitRegistrationPage;

    await test.step('Load the event listing page with the migrated (In Person) instance active', async () => {
      await reactivateSummitEvent(EVENT_FORMAT_MIGRATION_EVENT_NAME);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      register = new summitRegistrationPage(page, { EventName: EVENT_FORMAT_MIGRATION_EVENT_NAME });
      await verifyEventAvailabilityAndDate(page, register, { EventName: EVENT_FORMAT_MIGRATION_EVENT_NAME });
    });

    await test.step('Filtering by Event Format = In Person returns the migrated instance', async () => {
      await register.eventFormatFilterButtonElement.click();
      await register.eventFormatOption('In Person').click();
      await page.waitForTimeout(1500);

      await expect(
        register.eventCard,
        'A migrated instance (Location Type Override = In Person) should be returned by the Event Format filter under its new value'
      ).toBeVisible();
    });
  });

});
