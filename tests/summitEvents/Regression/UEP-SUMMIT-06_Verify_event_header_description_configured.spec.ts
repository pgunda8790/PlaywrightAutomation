import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL } from '../../../utils/apiHelper';
import { getSummitRegistrationRows, matchSummitEventByName } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  // Scoped to a backend check: confirms the admin-configured Header/
  // Description field actually has a value set on the Event record. The
  // literal "click Edit in Salesforce Setup, type into the field, Save" UI
  // action isn't automated here — there's no confirmed locator yet for that
  // edit panel (see summitEventPage.ts, which only has a Registration-Status
  // edit flow, nothing for Event-level text fields). UEP-SUMMIT-60 is the
  // paired student-facing check that this value actually renders.
  test('[UEP-SUMMIT-06] Verify the Event Description/Header field is configured on the Event record', async () => {
    const accessToken = await getSFAccessToken();
    const events = await runSOQL(`SELECT Id, Name, Event_Name__c, Event_Short_Listing_Description__c FROM Summit_Events__c`, accessToken);

    const matchedEvent = matchSummitEventByName(events, registerData.EventName);

    expect(matchedEvent, `Event "${registerData.EventName}" not found in Salesforce`).toBeTruthy();
    expect(
      matchedEvent.Event_Short_Listing_Description__c,
      `Event_Short_Listing_Description__c should be configured (non-blank) on "${matchedEvent.Name}"`
    ).toBeTruthy();
  });

});
