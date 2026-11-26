import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import { runSOQL } from '../../utils/apiHelper';
import { loginSF } from '../../utils/auth';
import { summitEventSF } from '../../pages/summitEvents/summitEventPage';

test('dump Summit Events Registrations related list table structure', async ({ page }) => {
  const accessToken = await getSFAccessToken();
  const events = await runSOQL(`SELECT Id, Name FROM Summit_Events__c`, accessToken);
  const matchedEvent = events.find((r: any) => r.Name.toLowerCase().includes('free event automation'));
  console.log('Event Id:', matchedEvent?.Id);

  await loginSF(page);
  await page.goto(`${process.env.orgURL}/lightning/r/Summit_Events__c/${matchedEvent.Id}/view`);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(3000);

  const summitSF = new summitEventSF(page, {});
  await summitSF.summitEventRegistration.click({ timeout: 5000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(8000);
  await page.screenshot({ path: 'test-results/_relatedListDump.png', fullPage: true });

  // Dump header columns
  const headers = await page.locator("//th[@role='columnheader']").allTextContents();
  console.log('COLUMN HEADERS:', JSON.stringify(headers));

  // Dump first 5 data rows fully
  const rows = page.locator("//tr[@role='row']");
  const count = await rows.count();
  console.log('ROW COUNT (currently rendered):', count);
  for (let i = 0; i < Math.min(count, 40); i++) {
    const cells = await rows.nth(i).locator('td, th').allTextContents();
    console.log(`ROW ${i}:`, JSON.stringify(cells));
  }

  console.log('ROW 1 OUTER HTML:', await rows.nth(1).evaluate(el => el.outerHTML).catch(() => 'N/A'));
});
