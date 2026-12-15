import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import { runSOQL } from '../../utils/apiHelper';

// Read-only diagnostic: finds every Summit_Events__c record that is currently
// Active AND has an End_Date__c in the past, org-wide — not limited to the
// event names any one spec/data-sheet knows about. Makes no writes.
// Run with the matching TEST_ENV, e.g.
// `TEST_ENV=ueptest npx playwright test tests/_checkAllActiveExpiredEvents.spec.ts --project=chromium`
test('find every Active Summit event with an expired date window', async () => {
  const accessToken = await getSFAccessToken();
  const today = new Date().toISOString().slice(0, 10);

  const records = await runSOQL(
    `SELECT Id, Name, Event_Name__c, Event_Status__c, Start_Date__c, End_Date__c, LastModifiedDate
     FROM Summit_Events__c
     WHERE Event_Status__c = 'Active' AND End_Date__c < ${today}
     ORDER BY End_Date__c ASC`,
    accessToken
  );

  console.log(`Found ${records.length} Active Summit event(s) with End_Date__c before ${today}:\n`);
  for (const r of records) {
    console.log(`[Active] "${r.Name}" (Event_Name__c: "${r.Event_Name__c}", ${r.Id}) Start=${r.Start_Date__c} End=${r.End_Date__c} LastModified=${r.LastModifiedDate}`);
  }
});
