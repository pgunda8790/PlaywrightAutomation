import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import { runSOQL, updateRecord } from '../../utils/apiHelper';

// Scratch/dev one-shot fix: clears the stray "external event" config on
// "All Features Event Automation" that was sending its Register button to
// https://www.microsoft.com instead of the internal registration wizard.
// Root cause (found via tests/_inspectAllFeaturesRegisterConfig.spec.ts):
//   - Summit_Events_Instance__c.zBU_External_Event_Link_Override__c = "https://www.microsoft.com"
//   - Summit_Events__c.zBU_External_Event__c = true
//   - Summit_Events__c.zBU_External_Event_Registration_Link__c = "https://www.google.com"
// None of these are set anywhere in this repo's automation -- set directly
// in Salesforce, presumably while testing the external-event feature, and
// never cleared. This event is meant to exercise the full internal wizard
// (guests/donation/appointments/payment per summit_6_AllFeatures.spec.ts),
// so it should not be an external-link event at all.
//
//   TEST_ENV=ueptest npx playwright test tests/_fixAllFeaturesExternalLink.spec.ts --project=chromium

// Same default-date-window math as getDefaultDateWindow() in
// summitEventSetupHelper.ts (not exported) -- Salesforce re-validates the
// whole record on any PATCH, so a stale Start/End Date rejects this fix with
// "Event Start Date cannot be prior to Today" even though it never touches
// the date fields itself.
function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
function addOneMonth(date: Date): Date {
  const result = new Date(date);
  const day = result.getDate();
  result.setMonth(result.getMonth() + 1);
  if (result.getDate() !== day) result.setDate(0);
  return result;
}
function getDefaultDateWindow(): { start: string; end: string } {
  const start = new Date();
  start.setDate(start.getDate() + 15);
  const end = addOneMonth(start);
  return { start: formatDate(start), end: formatDate(end) };
}

test('fix: clear external-event override on All Features Event Automation', async () => {
  test.setTimeout(60000);

  const accessToken = await getSFAccessToken();
  const { start, end } = getDefaultDateWindow();

  const events = await runSOQL(
    `SELECT Id FROM Summit_Events__c WHERE Name = 'All Features Event Automation'`,
    accessToken
  );
  if (events.length === 0) throw new Error('Summit_Events__c "All Features Event Automation" not found');
  const eventId = events[0].Id;

  const instances = await runSOQL(
    `SELECT Id FROM Summit_Events_Instance__c WHERE Event__c = '${eventId}' ORDER BY LastModifiedDate DESC`,
    accessToken
  );

  console.log(`Clearing zBU_External_Event__c / zBU_External_Event_Registration_Link__c on Summit_Events__c ${eventId} (and healing Start_Date__c/End_Date__c)`);
  await updateRecord('Summit_Events__c', eventId, {
    zBU_External_Event__c: false,
    zBU_External_Event_Registration_Link__c: null,
    Start_Date__c: start,
    End_Date__c: end,
  }, accessToken);

  for (const instance of instances) {
    console.log(`Clearing zBU_External_Event_Link_Override__c on Summit_Events_Instance__c ${instance.Id} (and healing Instance_Start_Date__c/Instance_End_Date__c)`);
    await updateRecord('Summit_Events_Instance__c', instance.Id, {
      zBU_External_Event_Link_Override__c: null,
      Instance_Start_Date__c: start,
      Instance_End_Date__c: end,
    }, accessToken);
  }

  console.log('✅ Done. Re-run tests/_reproRegisterRedirect.spec.ts to confirm the Register button now links to the internal registration form.');
});
