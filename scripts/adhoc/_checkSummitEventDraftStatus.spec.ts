import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import { runSOQL } from '../../utils/apiHelper';
import { getSummitRegistrationRows } from '../../utils/summitHelpers/summitRegistrationHelper';
import { checkSummitEventExists } from '../../utils/summitHelpers/summitEventSetupHelper';

// Read-only diagnostic: reports live Event_Status__c / date window for every
// Summit event the "Summit Registration" data sheet knows about, so we can
// see which ones are sitting Active (and possibly expired) instead of parked
// back to Draft. Makes no writes.
// Run with the matching TEST_ENV, e.g.
// `TEST_ENV=ueptest npx playwright test scripts/adhoc/_checkSummitEventDraftStatus.spec.ts --project=chromium`
test('report live Draft/Active status of every known Summit event', async () => {
  const rows: any[] = getSummitRegistrationRows();
  const uniqueNames = new Set<string>();
  for (const row of rows) {
    const name = row.EventName?.trim();
    if (name) uniqueNames.add(name);
  }

  const accessToken = await getSFAccessToken();
  const today = new Date().toISOString().slice(0, 10);

  console.log(`Checking ${uniqueNames.size} known Summit event name(s) against TEST_ENV=${process.env.TEST_ENV}...\n`);

  for (const eventName of uniqueNames) {
    const event = await checkSummitEventExists(eventName);
    if (!event) {
      console.log(`[missing] "${eventName}" — no Summit_Events__c record found`);
      continue;
    }
    const [r] = await runSOQL(
      `SELECT Id, Name, Event_Status__c, Start_Date__c, End_Date__c FROM Summit_Events__c WHERE Id = '${event.Id}'`,
      accessToken
    );
    const expired = r?.End_Date__c && String(r.End_Date__c) < today;
    const flag = r?.Event_Status__c === 'Active' && expired ? '  <-- ACTIVE + EXPIRED' : '';
    console.log(`[${r?.Event_Status__c}] "${r?.Name}" (fixture: "${eventName}", ${r?.Id}) Start=${r?.Start_Date__c} End=${r?.End_Date__c}${flag}`);
  }
});
