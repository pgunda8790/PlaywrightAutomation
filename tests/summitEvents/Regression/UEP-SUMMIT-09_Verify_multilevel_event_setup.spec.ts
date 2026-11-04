import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import {
  ensureSummitEventReady,
  markSummitEventDraft,
  checkSummitEventExists,
  getSummitEventInstanceRows,
  checkSummitEventInstanceByTitle,
} from '../../../utils/summitHelpers/summitEventSetupHelper';

const EVENT_NAME = 'Multi-Level Event Automation';

test.describe('Summit Event Setup', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(EVENT_NAME);
  });

  test('[UEP-SUMMIT-09] Create Multi-Level Event and verify its child instances', async () => {
    const eventId = await ensureSummitEventReady(EVENT_NAME);
    expect(eventId, `ensureSummitEventReady returned no Id for "${EVENT_NAME}"`).toBeTruthy();

    const event = await checkSummitEventExists(EVENT_NAME);
    expect(event, `Event "${EVENT_NAME}" was not found in Salesforce after setup`).toBeTruthy();

    // "Related Objects section displays related Event Instances" (QA's
    // expected outcome) — verified at the data layer: every instance named
    // in the "Summit Event Instances" sheet for this event must exist and be
    // Active, same as the Related List a Summit Events admin would see on
    // the event record page.
    const instanceRows = getSummitEventInstanceRows(EVENT_NAME);
    expect(instanceRows.length, 'No "Summit Event Instances" rows configured for this event').toBeGreaterThan(0);

    for (const row of instanceRows) {
      const instance = await checkSummitEventInstanceByTitle(eventId!, row.Instance_Title__c);
      expect(instance, `Child instance "${row.Instance_Title__c}" was not created under "${EVENT_NAME}"`).toBeTruthy();
      expect(instance?.Active_Status__c, `Child instance "${row.Instance_Title__c}" is not Active`).toBe('Active');
    }
  });

});
