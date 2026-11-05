import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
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

  test('[HOME-003] The Event Home Page hero image banner can be configured and renders correctly across devices', async () => {
    test.skip(true, 'No confirmed locator exists anywhere in this suite for a hero image banner element — needs live exploration first.');
  });

  test('[HOME-004] The Event Home Page description section can be edited and the updated content renders correctly for visitors', async () => {
    test.skip(true, 'No confirmed locator or admin-side editing path exists anywhere in this suite for the Home Page\'s own description section (distinct from a per-event description) — needs live exploration first.');
  });

  test('[HOME-005] The Experience Cloud site is live under the correct name/URL, with consistent branding and no private-data exposure to unauthenticated visitors', async () => {
    test.skip(true, 'Partially achievable (reachability is already proven by HOME-002 above) but "consistent branding on every page" and "no private constituent data exposed" need a live exploration pass to define what to actually check and where — not yet attempted this session.');
  });

  test('[HOME-006] Legacy "Events" tab / Encompass calendar links redirect to the current Advancement Event Home Page', async () => {
    test.skip(true, 'No confirmed legacy URLs exist anywhere in this suite\'s config/fixtures to test a redirect FROM — needs the actual legacy link(s) identified first.');
  });

});
