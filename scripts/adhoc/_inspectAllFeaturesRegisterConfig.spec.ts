import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import { runSOQL, describeObject } from '../../utils/apiHelper';

// Scratch/dev tool: read-only investigation of where the broken Register
// href (https://www.microsoft.com) on "All Features Event Automation" comes
// from -- is it a real Salesforce field we could safely fix via
// updateRecord(), or hardcoded in an Experience Builder page/component
// (which would need an admin in the Builder UI, not automation)?
// Checks every URL-ish field on the Summit_Events__c + Summit_Events_Instance__c
// schema for both objects, then prints their actual values for this event's
// record(s). Makes NO writes.
//
//   TEST_ENV=ueptest npx playwright test tests/_inspectAllFeaturesRegisterConfig.spec.ts --project=chromium

test('inspect Summit_Events__c / Summit_Events_Instance__c schema + values for All Features Event Automation', async () => {
  test.setTimeout(60000);

  const accessToken = await getSFAccessToken();

  const events = await runSOQL(
    `SELECT Id, Name FROM Summit_Events__c WHERE Name = 'All Features Event Automation'`,
    accessToken
  );
  console.log('Summit_Events__c match:', JSON.stringify(events));

  if (events.length === 0) {
    console.log('No Summit_Events__c record found by that exact Name.');
    return;
  }
  const eventId = events[0].Id;

  const instances = await runSOQL(
    `SELECT Id, Name, Active_Status__c FROM Summit_Events_Instance__c WHERE Event__c = '${eventId}' ORDER BY LastModifiedDate DESC`,
    accessToken
  );
  console.log('Summit_Events_Instance__c rows:', JSON.stringify(instances, null, 2));

  for (const objectApiName of ['Summit_Events__c', 'Summit_Events_Instance__c']) {
    const describe = await describeObject(objectApiName, accessToken);
    const urlish = describe.fields.filter((f: any) =>
      /url|link|external|register|website|page/i.test(f.name) || f.type === 'url'
    );
    console.log(`\n${objectApiName} fields matching url/link/external/register/website/page (or type=url):`);
    console.log(urlish.map((f: any) => `  ${f.name} (${f.type})`).join('\n'));
  }

  // Pull every field's value (FIELDS(ALL) requires an explicit LIMIT) for the
  // event record and its most recent instance, so we can eyeball anything
  // currently set to microsoft.com.
  const [eventAll] = await runSOQL(`SELECT FIELDS(ALL) FROM Summit_Events__c WHERE Id = '${eventId}' LIMIT 1`, accessToken);
  console.log('\nSummit_Events__c full record:');
  console.log(JSON.stringify(eventAll, null, 2));

  if (instances.length > 0) {
    const [instanceAll] = await runSOQL(`SELECT FIELDS(ALL) FROM Summit_Events_Instance__c WHERE Id = '${instances[0].Id}' LIMIT 1`, accessToken);
    console.log('\nSummit_Events_Instance__c (most recent) full record:');
    console.log(JSON.stringify(instanceAll, null, 2));
  }
});
