import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL } from '../../../utils/apiHelper';

// Jira cross-check (2026-11-12, all 5 stories Done): UEP-1764 (SYNC-001) and
// UEP-1881 (SYNC-003) are process/documentation-only ACs — a "documented
// decision rule" and "manual aggregation during coexistence" are organizational
// practices with no UI surface to assert on, not product behavior. UEP-2257
// (SYNC-004) is a one-time spreadsheet-handoff Task (produce a file, get it
// reviewed) — also not a product behavior. These three stay skipped for that
// reason, not for lack of Encompass credentials as the stub previously said.
//
// SYNC-002 and SYNC-005 are different: both route through fields that live
// entirely on the Summit side (zBU_External_Event__c,
// zBU_External_Event_Registration_Link__c confirmed live via describe() on
// Summit_Events__c 2026-11-12) and a Summit-rendered "Signature Events"
// sidebar — no real Encompass access is actually needed to exercise them, only
// a Summit event configured to point externally. The previous "depends on
// Encompass access" skip for these two was a stale assumption; see
// FILTER-005-011's memory for the same lesson about not inferring a gap
// purely from an old note without a fresh live check.
test.describe('Summit/Encompass Integration', () => {

  // ── JIRA STORY: UEP-1764 (Done) — Event-Routing Decision Rule ──
  // Validation points: NOT AUTOMATED. AC is a documented process/decision
  // rule plus a staff-facing source-system field/flag — no UI behavior
  // beyond what SYNC-002 already exercises (zBU_External_Event__c).
  // ──────────────────────────────────────────────────────────────
  //
  // [SYNC-001] UEP-1764's AC is 3 bullets, all organizational: "documented
  // decision rule" for routing, an understanding that events live in Summit
  // with registration in Encompass, and "a staff-facing reference (or field/
  // flag)" of source system — satisfied by zBU_External_Event__c existing at
  // all (confirmed via SYNC-002), not a UI behavior of its own to assert on.
  test('[SYNC-001] Event-routing decision rule creates the event in the correct system with a visible source-system indicator', async () => {
    test.skip(true, 'UEP-1764\'s AC is a documented process/decision-rule and a staff-facing field/flag indicating source system — no distinct UI behavior beyond what SYNC-002 already exercises (zBU_External_Event__c). Not a product behavior to automate.');
  });

  // ── JIRA STORY: UEP-1765 (Done) — Unified event discovery across both systems ──
  // Validation points covered in this scenario:
  //   1. At least one externally-routed (zBU_External_Event__c=true), Active
  //      Summit event exists with a future instance.
  //   2. That event's card renders on the public Summit listing.
  //   3. Its Details page shows exactly one "Register" link.
  //   4. That Register link opens in a new tab (target="_blank").
  //   5. That link's href resolves to the event's own
  //      zBU_External_Event_Registration_Link__c, NOT the internal
  //      /engage/events/register flow.
  // ──────────────────────────────────────────────────────────────────────
  //
  // [SYNC-002] Confirmed live 2026-11-12: this org has many real, Active,
  // externally-routed Summit events (zBU_External_Event__c=true) — Encompass
  // events like "Welcome to Your Network 2026: Austin" surfaced via UEP-2257's
  // own spreadsheet-load process. Picks whichever such event has the
  // soonest-upcoming instance at run time (rather than hardcoding one specific
  // event name) so this doesn't go stale once a particular event's date
  // passes. Confirms the full routing chain: card renders on the public
  // listing -> "More Info" -> Details page's "Register" link resolves to the
  // event's own zBU_External_Event_Registration_Link__c (not the internal
  // /engage/events/register flow), opening in a new tab.
  test('[SYNC-002] An externally-routed (Encompass) event surfaces on the Summit listing and its Register link routes to the external URL', async ({ page }) => {
    const accessToken = await getSFAccessToken();
    const todayStr = new Date().toISOString().slice(0, 10);

    const externalEvents = await runSOQL(
      `SELECT Id, Event_Name__c, zBU_External_Event_Registration_Link__c
       FROM Summit_Events__c
       WHERE zBU_External_Event__c = true AND Event_Status__c = 'Active'`,
      accessToken
    );
    expect(externalEvents.length, 'At least one externally-routed Summit event should exist to exercise this scenario').toBeGreaterThan(0);

    let chosen: { Event_Name__c: string; zBU_External_Event_Registration_Link__c: string } | null = null;
    for (const ev of externalEvents) {
      const instances = await runSOQL(
        `SELECT Instance_Start_Date__c FROM Summit_Events_Instance__c
         WHERE Event__c = '${ev.Id}' AND Active_Status__c = 'Active' AND Instance_Start_Date__c >= ${todayStr}
         ORDER BY Instance_Start_Date__c ASC LIMIT 1`,
        accessToken
      );
      if (instances.length > 0) {
        chosen = ev;
        break;
      }
    }
    expect(chosen, 'At least one externally-routed event should have a future, Active instance').not.toBeNull();
    const eventName = chosen!.Event_Name__c;
    const expectedLink = chosen!.zBU_External_Event_Registration_Link__c;

    const register = new summitRegistrationPage(page, { EventName: eventName });

    await test.step(`"${eventName}" renders on the public listing`, async () => {
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      const card = register.eventCardByName(eventName).first();
      // Paginate forward a bounded number of months if not on the default view.
      for (let i = 0; i < 6 && !(await card.isVisible().catch(() => false)); i++) {
        await register.nextMonthButton.click();
        await page.waitForTimeout(800);
      }
      await expect(card, `"${eventName}" card should render on the public listing`).toBeVisible();
    });

    await test.step('The Details page\'s Register link routes to the external Encompass URL, not the internal registration flow', async () => {
      await register.moreInfoLink.first().click();
      await page.waitForURL('**/engage/events/detail**');
      const registerLink = page.locator("//a[normalize-space()='Register']");
      await expect(registerLink, 'Exactly one Register link should render on the Details page').toHaveCount(1);
      await expect(registerLink, 'Register link should open in a new tab (external destination)').toHaveAttribute('target', '_blank');
      const href = await registerLink.getAttribute('href');
      expect(href, 'Register link should route to this event\'s own external Encompass registration link').toBe(expectedLink);
    });
  });

  // ── JIRA STORY: UEP-1881 (Done) — Shared Digests/Listings During Coexistence ──
  // Validation points: NOT AUTOMATED. AC describes an internal operating
  // procedure (manual aggregation now, automated later) with no
  // corresponding UI/data surface to assert against.
  // ──────────────────────────────────────────────────────────────
  //
  // [SYNC-003] UEP-1881's AC is purely about the aggregation PROCESS being
  // manual-vs-automated during coexistence ("digests/listings... performed
  // manually" / "aggregation is automated" after full migration) — no UI
  // element renders a status for this, it describes an internal operating
  // procedure.
  test('[SYNC-003] Events from both systems are represented in shared digests/listings during the coexistence period', async () => {
    test.skip(true, 'UEP-1881\'s AC describes an internal operating procedure (manual aggregation now, automated later) with no corresponding UI/data surface to assert against — not a product behavior.');
  });

  // ── JIRA STORY: UEP-2257 (Done) — Encompass Event Spreadsheet Load Process ──
  // Validation points: NOT AUTOMATED. AC is about a one-time spreadsheet
  // deliverable's completeness/formatting, not a rendered page this suite
  // can load and assert against.
  // ──────────────────────────────────────────────────────────────
  //
  // [SYNC-004] UEP-2257 is a one-time data-collection Task (produce and hand
  // off a spreadsheet of Encompass event details for loading into Summit) —
  // its own AC is about the spreadsheet's completeness/formatting, not a
  // rendered page.
  test('[SYNC-004] An Encompass event loaded via the compiled spreadsheet process displays correctly on the Summit listing page', async () => {
    test.skip(true, 'UEP-2257\'s AC is about producing/validating a one-time data-collection spreadsheet (column format, no blank required fields, reviewed by event owners) — a process deliverable, not a page this suite can load and assert against.');
  });

  // ── JIRA STORY: UEP-2226 (Done) — Signature Events Sidebar ──
  // Validation points: NOT AUTOMATED. Sidebar section and its named links
  // are confirmed visible on the Event Home Page, but the story's own
  // comment thread flags unresolved link-behavior issues (a placeholder
  // link 404s with "use your Back button" messaging despite opening in a
  // new tab) — needs a fresh live check of current link behavior before
  // writing a real assertion.
  // ──────────────────────────────────────────────────────────────
  test('[SYNC-005] The Signature Events section shows selectable events that open the correct Encompass page', async () => {
    test.skip(true, 'Needs live exploration first: the sidebar section and its named links (Alumni Weekend, Reunion, etc.) are confirmed visible on the Event Home Page, but UEP-2226\'s own comment thread flags unresolved issues (a placeholder link 404s with "use your Back button" messaging despite there being no back button, since links open in a new tab) — needs a fresh live check of current link behavior before writing a real assertion.');
  });

});
