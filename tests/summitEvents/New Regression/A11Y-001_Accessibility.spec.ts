import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { tag, label } from 'allure-js-commons';
import AxeBuilder from '@axe-core/playwright';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

test.describe('Accessibility', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // ── JIRA STORY: UEP-1576 (Done) — Event Listing Page Compliance w/ WCAG 2.2 AA Accessibility ──
  //
  // Automated here, via axe-core (@axe-core/playwright) against the public
  // event listing page:
  //   - Color contrast, missing/empty alt text, missing form labels, ARIA
  //     role/attribute misuse, landmark/heading structure, and the rest of
  //     axe-core's automatically-detectable WCAG 2.0/2.1/2.2 A/AA rules.
  //
  // Still needs MANUAL QA (axe-core cannot detect these — it only inspects
  // the static DOM, not actual assistive-technology behavior):
  //   - Real screen reader narration/announcement correctness (NVDA/VoiceOver/
  //     JAWS) — axe can flag a missing aria-label, not whether what IS
  //     announced makes sense.
  //   - A full keyboard-only navigation walkthrough: tab order, visible focus
  //     indicator, no keyboard traps.
  //   - A drag-and-drop alternative, if any drag interaction exists on this
  //     page.
  //   - Page usability at 200%+ browser zoom/magnification.
  //   - Mobile touch-target sizing — partially covered by MOBILE-001's own
  //     responsive-breakpoint checks, not duplicated here.
  // Industry estimates put axe-core's automatic coverage at roughly 30-50% of
  // real WCAG issues — periodically running wave.webaim.org (or a real AT
  // session) against summitEventUrl is still needed for the rest, per
  // UEP-1576's own AC.
  //
  // KNOWN LIVE BUG, confirmed 2026-12-11: 88 serious color-contrast
  // violations (WCAG 1.4.3) on the public event listing page — date blocks,
  // the "In Person"/"Closed"/"General Public" badges, meta text, venue
  // address, card descriptions, and the site footer copyright line all
  // render as low as 1.6:1 against the required 4.5:1. Cross-checked against
  // Jira: UEP-1576's AC bullet 1 ("Site pages meet WCAG 2.2 AA; at minimum
  // 2.1 AA") inherently includes 1.4.3 Contrast (Minimum), a core WCAG AA
  // success criterion, even though it isn't broken out as its own bullet.
  // The linked bug UEP-2599 ("Accessibility issues from WAVE analysis") has a
  // QA comment claiming WAVE found "no contrast errors" on this same page —
  // that reads as a false negative, not contradicting evidence: that same
  // ticket's own later diagnosis is that Salesforce's Shadow DOM blinded
  // WAVE's scanner to the page's real structure (it couldn't even detect
  // headings/regions, for the identical reason). Every violation below lives
  // inside custom LWCs (c-summit-events-event-list, c-summit-events-
  // calendar) behind that same Shadow DOM boundary — axe-core (run here via
  // Playwright) natively pierces Shadow DOM, which is exactly why it caught
  // what WAVE's bookmarklet-based scan structurally could not.
  // ──────────────────────────────────────────────────────────────
  test('[A11Y-001] Event pages comply with WCAG 2.2 AA for screen reader, keyboard-only, and mobile-touch assistive technology use', async ({ page }) => {
    test.fail(true, 'Org-side: 88 serious WCAG 1.4.3 color-contrast violations on the public event listing page (date blocks, format/closed/audience badges, meta text, venue address, card descriptions, footer copyright) — as low as 1.6:1 against the required 4.5:1 (confirmed live 2026-12-11, UEP-1576).');
    await tag('known-issue');
    await label('knownIssue', 'A11Y-001: 88 serious color-contrast (WCAG 1.4.3) violations on the event listing page, as low as 1.6:1 vs. required 4.5:1');

    let register!: summitRegistrationPage;

    await test.step('Load the public event listing page', async () => {
      await reactivateSummitEvent(registerData?.EventName);
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');

      register = new summitRegistrationPage(page, registerData);
      await verifyEventAvailabilityAndDate(page, register, registerData);
    });

    const results = await test.step('Scan the page with axe-core (WCAG 2.0/2.1/2.2 A/AA rules)', async () => {
      return new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
    });

    await test.step('No serious/critical automatically-detectable WCAG AA violations are reported', async () => {
      const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(
        blocking,
        `Serious/critical accessibility violations found:\n${JSON.stringify(blocking, null, 2)}`
      ).toEqual([]);
    });
  });

});
