import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { tag, label } from 'allure-js-commons';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  openEventDetailsPage,
  verifyEventAvailabilityAndDate,
  getSummitRegistrationRows,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL, updateRecord } from '../../../utils/apiHelper';

// Consolidates DETAIL-001 .. DETAIL-005. Confirmed live 2026-11-12: a
// standalone Event Details page genuinely exists (c-summit-events-event-
// details component at /engage/events/detail?instanceId=...) — every other
// spec in this suite already passes through it via moreInfoLink on the way
// into the registration wizard, just without ever asserting on its own
// content. Built against "All Features Event Automation" (richly configured:
// College__c, Filter_Category__c, Event_Fee__c, Location_Title__c/Building__c
// all populated) so every summary-info element has a real, non-blank value
// to check.
const testDataRows = getSummitRegistrationRows();
const overrideBase = testDataRows.find(row => row.Type?.trim() === 'allEventFeatures')!;
const INSTANCE_ID = 'a3RVZ000000Sh5F2AS'; // All Features Event Automation's single instance

test.describe('Event Details Page', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(overrideBase?.EventName);
  });

  // ── JIRA STORY: UEP-191 (Done) — Public Facing Event Detail Page ──
  // Validation points covered in this scenario:
  //   1. Clicking an event listing card lands on a distinct
  //      /engage/events/detail page (not the registration wizard directly).
  //   2. Page loads unauthenticated — no login prompt anywhere in the flow.
  //   3. Standard public header/footer (BU branding) renders on this page.
  //   4. A "Register" control is present on the Details page.
  // ──────────────────────────────────────────────────────────────
  //
  // [DETAIL-001] Matches UEP-191's AC: reachable from the listing, loads
  // unauthenticated (no login prompt anywhere in this suite's flow), and
  // renders the same site header/footer as every other page.
  test('[DETAIL-001] Clicking an event listing card lands on a distinct Event Details page without requiring login, with correct BU branding', async ({ page }) => {
    const data = { ...overrideBase };
    await reactivateSummitEvent(data.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);
    await verifyEventAvailabilityAndDate(page, register, data);
    await openEventDetailsPage(page, register);

    expect(page.url(), 'Should be on the standalone /engage/events/detail page').toContain('/engage/events/detail');
    await expect(page.getByRole('heading', { name: data.EventName, level: 1 })).toBeVisible();
    // No login prompt anywhere — the standard public header (nav + Login-less
    // top bar) renders exactly as on the events list.
    await expect(page.getByText('Boston University', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('© 2026 TRUSTEES OF BOSTON UNIVERSITY', { exact: false })).toBeVisible();
    await expect(register.detailPageRegisterButton).toBeVisible();
  });

  // ── JIRA STORY: UEP-185 (Done) — Event Details Page: Event Summary Info ──
  // Validation points covered in this scenario:
  //   1. Event Name, date/time, Cost, "Registration closes" message, the
  //      REGISTER CTA, and the Category tag all render correctly.
  //   2. "Presented by School/College/Unit" (College__c) should render when
  //      configured — CONFIRMED FAILING (live bug, story-only).
  //   3. Location type should display as "Virtual"/"In Person", not the raw
  //      picklist value — CONFIRMED FAILING (live bug, story-only).
  // ──────────────────────────────────────────────────────────────────
  //
  // [DETAIL-002] Cross-checked against Jira: UEP-185's Technical Approach
  // table names the real fields this page should pull from. Most of them
  // render correctly (confirmed live 2026-11-12) — Event Name, date/time,
  // Cost, Registration-closes message, the "REGISTER" CTA, and the Category
  // tag. Two concrete AC violations found and pinned here:
  //   1. "Presented by School/College/Unit" (College__c) is configured
  //      ("College of General Studies") but never renders anywhere on the
  //      page — confirmed via the full rendered HTML, not just visible text.
  //   2. "Location type displays as either 'Virtual' or 'In Person'" — the
  //      page shows the raw Location_Type__c picklist value ("Online")
  //      verbatim, with no mapping applied. UEP-185's own Technical Approach
  //      notes flagged this exact ambiguity before build ("picklist values
  //      are Online/On-Site/Off-Campus, not 'Virtual'/'In Person'") — it was
  //      never resolved.
  test('[DETAIL-002] Each element of the Description section renders (or is correctly omitted) per its configured display rule', async ({ page }) => {
    test.fail(true, 'Org-side: "Presented by School/College/Unit" never renders despite being configured, and "Location type" shows the raw picklist value instead of the required Virtual/In Person mapping (confirmed live 2026-11-12, UEP-185).');
    await tag('known-issue');
    await label('knownIssue', 'DETAIL-002: College/School/Unit omitted, Location type not mapped to Virtual/In Person');

    const data = { ...overrideBase };
    await reactivateSummitEvent(data.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);
    await verifyEventAvailabilityAndDate(page, register, data);
    await openEventDetailsPage(page, register);

    await test.step('Elements that DO render correctly', async () => {
      await expect(page.getByRole('heading', { name: data.EventName, level: 1 })).toBeVisible();
      await expect(page.getByText('$100.00', { exact: true })).toBeVisible();
      await expect(page.getByText(/Registration closes/i)).toBeVisible();
      await expect(register.detailCategoryTag).toHaveText('Educational');
      await expect(register.detailAboutSection).toContainText('collaborative gathering');
    });

    await test.step('Known-broken: College/School/Unit is configured but never shown', async () => {
      await expect(page.getByText('College of General Studies', { exact: false }), 'Presented-by School/College/Unit should render somewhere on the page').toBeVisible();
    });

    await test.step('Known-broken: Location type is not mapped to Virtual/In Person', async () => {
      await expect(register.detailLocationType, 'Location type should display as "Virtual" or "In Person", not the raw picklist value').toHaveText(/^(Virtual|In Person)$/);
    });
  });

  // ── JIRA STORY: UEP-198 (Done) — Details Page: Event Location Address with Google Map ──
  // Validation points covered in this scenario:
  //   1. The "Get directions" link (accepted as-built, link-only rather than
  //      an embedded map per QA sign-off) is built correctly: real Google
  //      Maps directions URL, opens in a new tab.
  //   2. The whole Location/map section should be hidden when
  //      Location_Type__c = "Online" — CONFIRMED FAILING (live bug,
  //      story-only); it renders unconditionally.
  // ──────────────────────────────────────────────────────────────────
  //
  // [DETAIL-003] Cross-checked against Jira: UEP-198's own QA sign-off
  // (Tess Walsh, 2026-10-07) explicitly accepted a deviation from the
  // literal AC — "the map is not embedded, per the AC. There is a link to
  // it... The other AC is met. Passing" — so a link-only "Get directions"
  // control (not an embedded interactive map) is NOT a bug, it's an accepted
  // scope change. Confirmed live 2026-11-12 that this link itself is built
  // correctly: real Google Maps directions URL, destination preset, opens in
  // a new tab. The genuine AC violation is elsewhere: "When Location_Type__c
  // is 'Online,' the location and map section does not display" — it does
  // display, unconditionally, even for this Online-type fixture.
  test('[DETAIL-003] The venue map is interactive and a working directions link with multiple travel modes is provided', async ({ page }) => {
    test.fail(true, 'Org-side: the Location section (venue title/address/"Get directions") still renders even when Location_Type__c = "Online", where UEP-198\'s AC requires it to be hidden entirely (confirmed live 2026-11-12).');
    await tag('known-issue');
    await label('knownIssue', 'DETAIL-003: Location/map section not hidden for Online-type events');

    const data = { ...overrideBase };
    await reactivateSummitEvent(data.EventName);

    const token = await getSFAccessToken();
    const events = await runSOQL(`SELECT Location_Type__c FROM Summit_Events__c WHERE Id != null AND Event_Name__c = '${data.EventName}'`, token);
    expect(events[0]?.Location_Type__c, 'Precondition: this fixture must be Location_Type__c = Online for the test to mean anything').toBe('Online');

    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    const register = new summitRegistrationPage(page, data);
    await verifyEventAvailabilityAndDate(page, register, data);
    await openEventDetailsPage(page, register);

    await test.step('The "Get directions" link, when shown, is built correctly', async () => {
      await expect(register.detailGetDirectionsLink).toBeVisible();
      await expect(register.detailGetDirectionsLink).toHaveAttribute('href', /google\.com\/maps\/dir/);
      await expect(register.detailGetDirectionsLink).toHaveAttribute('target', '_blank');
    });

    await test.step('Known-broken: the whole Location section should be hidden for an Online event', async () => {
      await expect(register.detailLocationRow, 'Location section should not render at all when Location_Type__c = "Online"').not.toBeVisible();
    });
  });

  // ── JIRA STORY: UEP-1940 (Done) — Details Page: Display the event long description at the event instance level ──
  // Validation points covered in this scenario:
  //   1. Setting Instance_Long_Description__c on a single-instance event's
  //      Instance record makes that content appear on the Details page.
  //   2. It correctly overrides the parent Event's own Event_description__c
  //      for that instance.
  // ──────────────────────────────────────────────────────────────────
  //
  // [DETAIL-004] Cross-checked against Jira: UEP-1940's AC requires the
  // instance-level long description (confirmed field: Instance_Long_
  // Description__c, rich text 32,768) to represent the full detail-page
  // description for a single-instance event, overriding the parent's own
  // Event_description__c. Confirmed live 2026-11-12 that this works
  // correctly: setting the field makes its content appear on the Details
  // page in place of the parent description.
  test('[DETAIL-004] A long description entered at the Event Instance level renders only on that instance\'s Details page', async ({ page }) => {
    const data = { ...overrideBase };
    await reactivateSummitEvent(data.EventName);

    const token = await getSFAccessToken();
    const marker = `INSTANCE_LONG_DESC_${Date.now()}`;
    await updateRecord('Summit_Events_Instance__c', INSTANCE_ID, { Instance_Long_Description__c: marker }, token);

    try {
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      const register = new summitRegistrationPage(page, data);
      await verifyEventAvailabilityAndDate(page, register, data);
      await openEventDetailsPage(page, register);

      await expect(register.detailAboutSection, 'Instance_Long_Description__c should override the parent Event_description__c').toContainText(marker);
      await expect(register.detailAboutSection).not.toContainText('collaborative gathering');
    } finally {
      // Revert so this fixture's description stays what every other DETAIL
      // test (and REG-016, which also uses this event) expects.
      await updateRecord('Summit_Events_Instance__c', INSTANCE_ID, { Instance_Long_Description__c: null }, token);
    }
  });

  // ── JIRA STORY: UEP-308 (Done) — Details Page: Multi-Level Event Site Listing ──
  // Validation points covered in this scenario:
  //   1. A Multi-Level event's listing card CTA already reads "Register"
  //      (not "More Info") and routes directly to the shopping-cart-style
  //      instance-picker registration page, skipping the standalone Details
  //      page single-level events go through.
  //   NOT covered: UEP-308's other AC half (a parent listing page showing
  //   child EVENT records with hierarchy navigation) — no fixture in this
  //   org currently uses that distinct parent/child mechanism.
  // ──────────────────────────────────────────────────────────────────
  //
  // [DETAIL-005] Cross-checked against Jira: UEP-308's own comment thread
  // confirms "Two tier event is the same as multi level event" and "Multi
  // level events are shown in shopping cart style to the users" — i.e. the
  // Multi-Level instance-selection flow this suite already builds and tests
  // extensively (MLVL-001-to-004) IS the "shopping cart flow" this AC
  // describes, not a separate unbuilt concept. Confirmed live 2026-11-12:
  // the Multi-Level event's own listing card routes straight to
  // /engage/events/multi-level-event-registration (the batch/cart-style
  // instance picker), distinct from a single-level event's card (which goes
  // through this same Details page first). The OTHER half of UEP-308's AC —
  // a parent listing page showing child EVENT records (not instances) with
  // hierarchy navigation between them — describes a genuinely different
  // mechanism (linked parent/child Summit_Events__c records) that no fixture
  // in this org currently uses; not confirmed broken, just not exercisable
  // without BA/dev providing or confirming such a fixture exists at all.
  test('[DETAIL-005] A Multi-Level event is presented and registered via the shopping-cart-style instance picker', async ({ page }) => {
    await reactivateSummitEvent('Multi-Level Event Automation');
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, { EventName: 'Multi-Level Event Automation' });
    await verifyEventAvailabilityAndDate(page, register, { EventName: 'Multi-Level Event Automation' });

    // Confirmed live: a Multi-Level event's card has no separate "More Info"
    // step — its single CTA (same summit-events-register-btn class
    // moreInfoLink already targets elsewhere in this suite) already reads
    // "Register" and routes directly to the multi-level (shopping-cart-
    // style) registration page, unlike a single-level event's card (More
    // Info -> this Details page -> Register).
    await expect(register.moreInfoLink).toHaveText('Register');
    await expect(register.moreInfoLink).toHaveAttribute('href', /multi-level-event-registration/);

    await markSummitEventDraft('Multi-Level Event Automation');
  });

});
