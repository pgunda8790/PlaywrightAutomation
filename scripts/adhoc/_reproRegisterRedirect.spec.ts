import { test } from '@playwright/test';
import { summitRegistrationPage } from '../../pages/summitEvents/summitRegistrationPage';
import { getSummitRegistrationRows } from '../../utils/summitHelpers/summitRegistrationHelper';

// Scratch/dev tool: reproduces the "clicking Register on All Features Event
// Automation navigates to a Microsoft page" report. Public registration
// portal only — no SF login needed. Logs every document-level navigation
// (including any redirect chain through a Microsoft domain) plus the final
// landing URL/title and a screenshot, instead of asserting anything.
//
//   TEST_ENV=ueptest npx playwright test tests/_reproRegisterRedirect.spec.ts --headed --project=chromium

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type === 'allEventFeatures');

test('repro: Register click destination for All Features Event Automation', async ({ page }) => {
  test.setTimeout(120000);

  if (!registerData) {
    throw new Error('No test-data row found with Type === "allEventFeatures"');
  }

  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      console.log('→ navigated to:', frame.url());
    }
  });
  page.on('request', (req) => {
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
      console.log('  nav request:', req.method(), req.url());
    }
  });

  await page.goto(process.env.summitEventUrl!);
  await page.waitForLoadState('domcontentloaded');
  console.log('Events home URL:', page.url());

  const register = new summitRegistrationPage(page, registerData);

  await register.eventCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/_repro-01-eventcard.png', fullPage: true });

  console.log('Clicking "More Info"...');
  await register.moreInfoLink.click();
  await page.waitForTimeout(3000);
  console.log('After More Info click, URL:', page.url());
  await page.screenshot({ path: 'test-results/_repro-02-after-moreinfo.png', fullPage: true });

  const registerButtonCount = await register.detailPageRegisterButton.count();
  console.log('Detail-page Register button count:', registerButtonCount);

  if (registerButtonCount === 0) {
    console.log('No "Register" link found on this page — dumping all anchor hrefs:');
    const hrefs = await page.locator('a').evaluateAll(links =>
      links.map(l => ({ text: l.textContent?.trim(), href: (l as HTMLAnchorElement).href }))
    );
    console.log(JSON.stringify(hrefs, null, 2));
  } else {
    const href = await register.detailPageRegisterButton.first().getAttribute('href');
    console.log('Register button href attribute:', href);

    console.log('Clicking "Register"...');
    await register.detailPageRegisterButton.first().click();
    await page.waitForTimeout(4000);
  }

  console.log('Final URL:', page.url());
  console.log('Final title:', await page.title());
  await page.screenshot({ path: 'test-results/_repro-03-final.png', fullPage: true });
});
