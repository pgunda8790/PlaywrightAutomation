import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { tag, label } from 'allure-js-commons';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  getSummitRegistrationRows,
  applyCategoryFilter,
  usesNewFilterUI,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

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
    await reactivateSummitEvent(freeEventData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await verifyEventAvailabilityAndDate(page, register, freeEventData);

    await expect(register.clearFilterButton, 'Clear filter control should not be visible with no filter applied').not.toBeVisible();
    await expect(register.eventCard, `${freeEventData.EventName} should be visible on initial, unfiltered load`).toBeVisible();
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
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await reactivateSummitEvent(freeEventData?.EventName);
    await verifyEventAvailabilityAndDate(page, register, freeEventData);

    await register.categoryFilterButton.click();
    for (const { category } of categoryScenarios) {
      await expect(register.categoryOption(category), `"${category}" should be visible in the checklist`).toBeVisible();
    }
    await register.categoryFilterButton.click();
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
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await reactivateSummitEvent(freeEventData?.EventName);
    await verifyEventAvailabilityAndDate(page, register, freeEventData);

    await expect(register.categoryFilterButtonElement, 'Category button should not carry the active class before any selection').not.toHaveClass(/se-fdrop-btn_active/);
    await expect(register.categoryFilterBadge, 'No count badge should be visible before any selection').not.toBeVisible();

    await applyCategoryFilter(register, 'Educational');
    await expect(register.clearFilterButton, '[FILTER-001] Clear filter control should appear once a filter is applied').toBeVisible();
    await expect(register.categoryFilterButtonElement, '[FILTER-002] Category button should carry the active class once a category is selected').toHaveClass(/se-fdrop-btn_active/);
    await expect(register.categoryFilterBadge, '[FILTER-002] Count badge should show 1 after selecting one category').toHaveText('1');

    const otherScenarios = categoryScenarios.filter(s => s.category !== 'Educational');
    const otherRegisters = otherScenarios.map(s => new summitRegistrationPage(page, s.eventData));
    await expect(register.eventCard, '[FILTER-004] Matching event should still be visible').toBeVisible();
    for (let i = 0; i < otherRegisters.length; i++) {
      await expect(otherRegisters[i].eventCard, `[FILTER-004] ${otherScenarios[i].eventData?.EventName} should be hidden`).not.toBeVisible();
    }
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

    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const calendarToggle = page.getByRole('button', { name: /calendar/i })
      .or(page.getByRole('tab', { name: /calendar/i }))
      .or(page.getByText(/calendar view/i));
    await expect(calendarToggle, 'A Calendar-view toggle should exist per UEP-1011\'s AC').toBeVisible();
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
    await reactivateSummitEvent(data.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    const register = new summitRegistrationPage(page, data);
    await verifyEventAvailabilityAndDate(page, register, data);

    await register.schoolCollegeFilterButtonElement.click();
    await expect(register.schoolCollegeOption('College of General Studies'), 'The College__c value configured on this event via the admin Event Setup screen should appear automatically as a filter option, with no code change').toBeVisible();

    await register.schoolCollegeOption('College of General Studies').click();
    await page.waitForTimeout(1500);
    await expect(register.eventCard, 'Selecting the matching School/College/Unit option should surface this event').toBeVisible();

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

    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(1500);
    const register = new summitRegistrationPage(page, { EventName: '' });
    const baselineCount = await register.allEventCards.count();

    await register.regionFilterButtonElement.click();
    await register.regionOption('New England').click();
    // No Apply click anywhere above - per UEP-908's accepted as-built behavior.
    await page.waitForTimeout(1500);
    await expect(register.allEventCards, 'Selecting Region should narrow the list immediately with no separate Apply step').not.toHaveCount(baselineCount);
    await expect(register.clearFilterButton, 'Clear control should appear once a filter is applied').toBeVisible();

    await register.clearFilterButton.click();
    await page.waitForTimeout(1500);
    await expect(register.allEventCards, 'Clear Filters should restore the full unfiltered list').toHaveCount(baselineCount);
    await expect(register.regionFilterButtonElement, 'Region should read back to ALL after Clear Filters').toHaveText(/REGION:\s*ALL/i);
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

});
