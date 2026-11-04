import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  getSummitRegistrationRows,
  applyCategoryFilter,
  clearCategoryFilter,
  usesNewFilterUI,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const freeEventData = testDataRows.find(row => row.Type?.trim() === 'FreeEvent')!;
const paidEventData = testDataRows.find(row => row.Type?.trim() === 'PaidEvent')!;

const alumniEventData = {
  EventName: 'Alumni Event',
  eventDisplayName: 'Alumni Event - Chess Competition',
};

// Same 3 categories UEP-SUMMIT-34 already confirmed live (2026-09-30) as real,
// active Category-checklist options. The sheet's own wording for this TCN
// ("Alumni, Graduate, Undergraduate, Public") doesn't match this org's actual
// Filter_Category__c taxonomy (see categoryFilterButton's comment in the page
// object — "Public" isn't a real option at all) — scoped to the confirmed
// categories instead of guessing new ones.
const categoryScenarios = [
  { eventData: alumniEventData, category: 'Young Alumni' },
  { eventData: freeEventData, category: 'Educational' },
  { eventData: paidEventData, category: 'Social' },
];

test.describe('Summit Events Filter Bar', () => {

  test.afterAll(async () => {
    for (const { eventData } of categoryScenarios) {
      await markSummitEventDraft(eventData?.EventName);
    }
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    for (const { eventData } of categoryScenarios) {
      await ensureSummitEventReady(eventData?.EventName);
    }
  });

  // Covers "filter options are displayed" + "selecting one shows only its
  // matching event". True multi-select (selecting 2+ categories at once) is
  // left out — that combination mechanic isn't confirmed/exercised anywhere
  // else in this suite yet, so asserting on it here would be a guess rather
  // than a verified behavior.
  test('[UEP-SUMMIT-75] Verify filter category options are displayed and selecting one shows only its matching event', async ({ page }) => {

    test.skip(!usesNewFilterUI(), "Category checklist is only on the new Filter UI (ueptest/uepdevsum) — see categoryFilterButton's own comment.");

    const register = new summitRegistrationPage(page, freeEventData);

    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await reactivateSummitEvent(freeEventData?.EventName);
    await verifyEventAvailabilityAndDate(page, register, freeEventData);

    await test.step('Verify each known category option is displayed in the filter checklist', async () => {
      await register.categoryFilterButton.click();
      for (const { category } of categoryScenarios) {
        await expect(register.categoryOption(category), `"${category}" option should be visible in the Category checklist`).toBeVisible();
      }
      // Close the checklist the same way applyCategoryFilter/clearCategoryFilter do.
      await register.categoryFilterButton.click();
    });

    await test.step('Select the "Educational" category and verify only its matching event is shown', async () => {
      const otherScenarios = categoryScenarios.filter(s => s.category !== 'Educational');
      const otherRegisters = otherScenarios.map(s => new summitRegistrationPage(page, s.eventData));

      await applyCategoryFilter(register, 'Educational');
      await expect(register.eventCard, `${freeEventData.EventName} should be visible while filtered to "Educational"`).toBeVisible();
      for (let i = 0; i < otherRegisters.length; i++) {
        await expect(otherRegisters[i].eventCard, `${otherScenarios[i].eventData?.EventName} should be hidden while filtered to "Educational"`).not.toBeVisible();
      }

      await clearCategoryFilter(register);
      for (const { eventData } of categoryScenarios) {
        await expect(new summitRegistrationPage(page, eventData).eventCard, `${eventData?.EventName} should be visible again after clearing the filter`).toBeVisible();
      }
    });

  });

});
