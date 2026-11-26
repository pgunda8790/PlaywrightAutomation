import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { tag, label } from 'allure-js-commons';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

test.describe('Homepage', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // ── JIRA STORY: UEP-188 (Done) [HOME-001] + UEP-768 (Done) [HOME-002] ──
  // Validation points covered in this scenario:
  //   1. [HOME-002] The public events homepage loads successfully in a
  //      fresh, unauthenticated browser context (no login required).
  //   2. [HOME-001] The event listing card renders with its date, month,
  //      and year preview information visible.
  // ──────────────────────────────────────────────────────────────
  //
  // [HOME-002] Every registration spec in this suite already proves the site
  // is reachable without authentication (none of them call loginSF before
  // page.goto(summitEventUrl)) — made explicit here with a fresh, isolated
  // browser context rather than just citing that pattern.
  // [HOME-001] The event listing card renders with accurate preview info
  // (name, date) — reuses the same confirmed eventCard/eventDate/eventMonth/
  // eventYear locators every other spec already depends on.
  test('[HOME-001][HOME-002] The public events homepage is reachable without authentication and renders event listing cards with accurate preview information', async ({ browser }) => {
    const context = await browser.newContext(); // fresh, no auth/session state
    const page = await context.newPage();

    await reactivateSummitEvent(registerData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);

    await expect(register.eventCard, 'Event card should render on the homepage').toBeVisible();
    await expect(register.eventDate, 'Event card should show its date').toBeVisible();
    await expect(register.eventMonth, 'Event card should show its month').toBeVisible();
    await expect(register.eventYear, 'Event card should show its year').toBeVisible();

    await context.close();
  });

  // ── JIRA STORY: UEP-184 (Done) — Event Home Page Hero Image Banner ──
  // Validation points covered in this scenario:
  //   1. Hero banner image element renders on the Home Page.
  //   2. Image has a non-empty alt attribute (accessibility requirement).
  //   3. Image has a real src (actually loads an uploaded image).
  // ──────────────────────────────────────────────────────────────────
  //
  // [HOME-003] Jira cross-check (UEP-184, Done): AC requires an uploaded hero
  // image spanning the page, overlay text/tagline, a destination URL, and
  // required alt text for accessibility. Confirmed live 2026-11-12:
  // `<img class="hero-banner-image" alt="EVENTS" src="...">` renders at the
  // top of the Home Page with a non-empty alt attribute. "Spans full width/
  // responsive on mobile/tablet/desktop" is covered by MOBILE-001's own
  // breakpoint checks rather than duplicated here.
  test('[HOME-003] The Event Home Page hero image banner can be configured and renders correctly across devices', async ({ page }) => {
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    const register = new summitRegistrationPage(page, registerData);

    await expect(register.heroBannerImage, 'Hero banner image should render on the Home Page').toBeVisible();
    const alt = await register.heroBannerImage.getAttribute('alt');
    expect(alt, 'Hero banner image should have non-empty alt text (UEP-184 AC: required for accessibility)').toBeTruthy();
    const src = await register.heroBannerImage.getAttribute('src');
    expect(src, 'Hero banner image should have a real src').toBeTruthy();
  });

  // ── JIRA STORY: UEP-2032 (Done) — Homepage: Event Home Page Description ──
  // Validation points covered in this scenario:
  //   1. Description paragraph is visible below the hero banner.
  //   2. Paragraph text contains the exact configured welcome copy.
  //   3. "Terrier Dispatch" hyperlink is visible and links to the alumni blog.
  //   4. A mailto:alumni@bu.edu contact link is present on the page.
  // ─────────────────────────────────────────────────────────────────────
  //
  // [HOME-004] Jira cross-check (UEP-2032, Done): AC specifies the exact
  // welcome paragraph text, a "Terrier Dispatch" hyperlink to the alumni
  // blog, and a mailto:alumni@bu.edu contact link, rendered below the hero
  // banner. Confirmed live 2026-11-12 via the real rendered markup — all
  // three present with the exact expected text/hrefs. "Editable by an
  // Advancement staff member" (the admin-side half of this AC) isn't
  // verifiable from this suite (no CMS/builder access), so this confirms the
  // visitor-facing rendering half only, same scope decision as UEP-1316's
  // QA comment that the content is admin-configured, not this suite's to
  // edit.
  test('[HOME-004] The Event Home Page description section renders the configured content for visitors', async ({ page }) => {
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    const register = new summitRegistrationPage(page, registerData);

    await expect(register.homeDescriptionParagraph, 'Home Page description paragraph should be visible').toBeVisible();
    await expect(register.homeDescriptionParagraph, 'Description should contain UEP-2032\'s configured welcome text').toContainText('Welcome back, Terriers');

    await expect(register.terrierDispatchLink, '"Terrier Dispatch" hyperlink should be visible').toBeVisible();
    await expect(register.terrierDispatchLink, 'Terrier Dispatch should link to the alumni blog').toHaveAttribute('href', /bu\.edu\/alumni\/news\/blog/);

    const mailtoLink = page.locator("a[href^='mailto:alumni@bu.edu']");
    await expect(mailtoLink.first(), 'A mailto:alumni@bu.edu contact link should be present').toBeAttached();
  });

  // ── JIRA STORY: UEP-2048 / UEP-2049 / UEP-2050 / UEP-2052 (all Done) ──
  // Provision Experience Cloud Site / Configure Public Guest User Access /
  // Header-Footer-Tab / Configure Unauthenticated Visitor Data Exposure.
  // Validation points covered in this scenario:
  //   1. Site header shows the Advancement site name ("Boston University
  //      Alumni & Friends") — UEP-2048.
  //   2. Site loads for an anonymous session with no forced login — UEP-2049
  //      (reinforced here, already proven by HOME-002).
  //   3. Header nav shows the exact 8-item set (Giving, Alumni services, Get
  //      involved, Events, Career resources, News & media, About, Give now)
  //      — UEP-2050.
  //   NOT covered: UEP-2052's "no private constituent data exposed" half —
  //   a negative-space claim this scenario deliberately does not attempt to
  //   prove (see rationale below).
  // ──────────────────────────────────────────────────────────────────
  //
  // [HOME-005] Jira cross-check (UEP-2048/2049/2050/2052, all Done): site
  // name "Boston University Alumni & Friends" (UEP-2048), public guest access
  // with no forced login (UEP-2049 — already proven unauthenticated by
  // HOME-002 above), header nav matching the exact 8-item set from UEP-2050's
  // AC, and guest read access restricted to only the 4 public Summit objects
  // (UEP-2052). Confirmed live 2026-11-12: all 8 nav labels present in the
  // header in the exact order specified. The "no private constituent data
  // exposed" half of UEP-2052 isn't independently re-verified here — it's an
  // org-wide sharing/FLS configuration, not something a page-content check
  // can positively prove absent; confirming its ABSENCE would need a
  // negative-space audit of every page this anonymous session can reach,
  // out of scope for this one scenario.
  test('[HOME-005] The site is live under the correct name, with consistent branding (header nav) for unauthenticated visitors', async ({ page }) => {
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    await expect(page.getByText('Boston University', { exact: false }).first(), 'Site header should show the Advancement site name').toBeVisible();
    await expect(page.getByText('Alumni & Friends', { exact: false }).first(), 'Site header should show the Advancement site name').toBeVisible();

    const expectedNavLabels = ['Giving', 'Alumni services', 'Get involved', 'Events', 'Career resources', 'News & media', 'About', 'Give now'];
    for (const label of expectedNavLabels) {
      await expect(page.getByRole('link', { name: label, exact: true }).first(), `Header nav should show "${label}" (UEP-2050 AC)`).toBeVisible();
    }
  });

  // ── JIRA STORY: UEP-1877 (Done) + UEP-1880 (Done) ──
  // Redirect Alumni & Friends Website Events Tab / Redirect Encompass Event
  // Calendar and Event Listing to Advancement Event Home Page.
  // Validation points covered in this scenario:
  //   1. bu.edu/alumni's "Events" nav link resolves to the new Advancement
  //      Event Home Page (/engage/events) — UEP-1877. PASSES.
  //   2. The legacy bookmarked Encompass calendar URL redirects to the new
  //      Event Home Page — UEP-1880. CONFIRMED FAILING (live bug, no linked
  //      Bug ticket yet).
  // ──────────────────────────────────────────────────────────────────
  //
  // [HOME-006] Jira cross-check (UEP-1877/UEP-1880, both Done): UEP-1877
  // covers the bu.edu/alumni site's own "Events" tab (and its "Find events
  // near me" link) now pointing directly at the new Advancement Event Home
  // Page — confirmed live 2026-11-12 (the header's "Events" nav link already
  // resolves to summitEventUrl itself). UEP-1880 covers the SEPARATE,
  // previously-bookmarked Encompass calendar URL
  // (trusted.bu.edu/s/1759/2-bu/19/interior.aspx?sid=1759&gid=2&pgid=1050)
  // actually redirecting to the new page for anyone with an old bookmark or
  // link in a previously-sent email.
  //
  // KNOWN LIVE BUG, confirmed 2026-11-12 (this suite): navigating directly to
  // that legacy Encompass URL returns HTTP 200 on the SAME url with no
  // redirect at all — the old Encompass calendar page still loads as-is. This
  // contradicts UEP-1880's own AC ("Old bookmarks and links in previously
  // sent emails resolve to the Advancement Event Home Page") despite the
  // story being marked Done. The story's own comment thread already shows
  // this exact ambiguity unresolved before close-out — a QA comment flagged
  // "how would someone test this... what known hyperlinks are we pointed to
  // the old calendar," and ownership was left an open question ("Han to
  // confirm resourcing - IS&T or ADV?") — consistent with the redirect itself
  // never actually having been implemented on the Encompass/IS&T side.
  test('[HOME-006] Legacy "Events" tab / Encompass calendar links redirect to the current Advancement Event Home Page', async ({ page }) => {
    test.fail(true, 'Org-side: the legacy Encompass calendar URL (trusted.bu.edu/.../interior.aspx?...pgid=1050) does not redirect to the new Advancement Event Home Page — it returns the old Encompass page directly (HTTP 200, same URL), contradicting UEP-1880\'s own AC despite the story being marked Done.');
    await tag('known-issue');
    await label('knownIssue', 'HOME-006: the legacy Encompass calendar URL does not redirect to the new Event Home Page (UEP-1880)');

    await test.step('The current bu.edu/alumni "Events" nav link already resolves to the new Event Home Page (UEP-1877)', async () => {
      await page.goto(process.env.summitEventUrl!);
      await page.waitForLoadState('domcontentloaded');
      const eventsNavLink = page.getByRole('link', { name: 'Events', exact: true }).first();
      await expect(eventsNavLink, 'UEP-1877: Events nav link should point at the Advancement Event Home Page').toHaveAttribute('href', /\/engage\/events/);
    });

    await test.step('The legacy bookmarked Encompass calendar URL should redirect here too (UEP-1880) — it does not', async () => {
      const legacyEncompassUrl = 'https://trusted.bu.edu/s/1759/2-bu/19/interior.aspx?sid=1759&gid=2&pgid=1050';
      await page.goto(legacyEncompassUrl, { waitUntil: 'domcontentloaded' });
      expect(page.url(), 'Legacy Encompass URL should redirect to the new Advancement Event Home Page').toContain('/engage/events');
    });
  });

});
