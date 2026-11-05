import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL } from '../../../utils/apiHelper';
import { getSummitRegistrationRows, matchSummitEventByName } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEventWithDonation')!;

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // Backend half only. There's no Salesforce-admin edit UI for these two
  // fields — confirmed live 2026-11-04 (expanded every section on all 3
  // record-page tabs for both an event with the field blank and one with it
  // set: zero "Cancel"-containing elements anywhere). "Cancel Review Page" is
  // actually the public Experience Cloud page a registrant sees after
  // clicking their registration's "Cancel Registration" link — Title and
  // Description render there, read-only, with no inline-edit affordance at
  // all. That page-rendering half is covered by the existing
  // [UEP-SUMMIT-03][UEP-SUMMIT-33] test in summit_4_FreeWithDonation.spec.ts,
  // which already drives the real register -> cancel-link -> review page ->
  // confirm flow — this just adds the matching backend config check, same
  // split as UEP-SUMMIT-06 (backend)/UEP-SUMMIT-60 (frontend render).
  test('[UEP-SUMMIT-03] Verify the Cancel Review Page title/description are configured on the Event record', async () => {
    const accessToken = await getSFAccessToken();
    const events = await runSOQL(`SELECT Id, Name, Event_Name__c, Event_Cancel_Review_Title__c, Event_Cancel_Review_Description__c FROM Summit_Events__c`, accessToken);

    const matchedEvent = matchSummitEventByName(events, registerData.EventName);
    expect(matchedEvent, `Event "${registerData.EventName}" not found in Salesforce`).toBeTruthy();

    expect(matchedEvent.Event_Cancel_Review_Title__c, 'Event_Cancel_Review_Title__c should be configured').toBeTruthy();
    expect(matchedEvent.Event_Cancel_Review_Description__c, 'Event_Cancel_Review_Description__c should be configured').toBeTruthy();
  });

});
