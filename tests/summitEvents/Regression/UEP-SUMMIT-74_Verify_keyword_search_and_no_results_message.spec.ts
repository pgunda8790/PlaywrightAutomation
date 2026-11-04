import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const freeEventData = testDataRows.find(row => row.Type?.trim() === 'FreeEvent')!;
const paidEventData = testDataRows.find(row => row.Type?.trim() === 'PaidEvent')!;

test.describe('Summit Events Filter Bar', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(freeEventData?.EventName);
    await markSummitEventDraft(paidEventData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    await ensureSummitEventReady(freeEventData?.EventName);
    await ensureSummitEventReady(paidEventData?.EventName);
  });

  test('[UEP-SUMMIT-74] Verify keyword search matches events and shows a message when nothing matches', async ({ page }) => {
    const register = new summitRegistrationPage(page, freeEventData);
    const otherRegister = new summitRegistrationPage(page, paidEventData);

    await reactivateSummitEvent(freeEventData?.EventName);
    await reactivateSummitEvent(paidEventData?.EventName);
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await verifyEventAvailabilityAndDate(page, register, freeEventData);

    await test.step('Search a keyword matching one event and verify only it is shown', async () => {
      await register.keywordFilterInput.fill('Free');
      await page.waitForTimeout(1000);

      await expect(register.eventCard, `${freeEventData.EventName} should match the keyword "Free"`).toBeVisible();
      await expect(otherRegister.eventCard, `${paidEventData.EventName} should be hidden when searching "Free"`).not.toBeVisible();
    });

    await test.step('Search a keyword matching nothing and verify the no-results message', async () => {
      await register.keywordFilterInput.fill('zzznonexistenteventxyz123');
      await page.waitForTimeout(1000);

      await expect(register.noEventsFoundMessage, 'Expected a "No events found" message for a non-matching keyword').toBeVisible();
    });

    await test.step('Clear the keyword and verify events are visible again', async () => {
      await register.keywordFilterInput.fill('');
      await page.waitForTimeout(1000);

      await expect(register.eventCard, `${freeEventData.EventName} should be visible again after clearing the keyword`).toBeVisible();
      await expect(otherRegister.eventCard, `${paidEventData.EventName} should be visible again after clearing the keyword`).toBeVisible();
    });
  });

});
