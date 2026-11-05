import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  getSummitRegistrationRows,
  applyCategoryFilter,
  usesNewFilterUI,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const registerData = getSummitRegistrationRows().find((row) => row.Type?.trim() === 'FreeEvent')!;

test.describe('Summit Events Filter Bar', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(registerData?.EventName);
  });

  test('[UEP-SUMMIT-01] Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(registerData?.EventName);
    expect(eventId).toBeTruthy();
  });

  test('[UEP-SUMMIT-62] Verify selected filters are visually distinguishable with a highlighted/active state', async ({ page }) => {

    test.skip(!usesNewFilterUI(), "Category checklist is only on the new Filter UI (ueptest/uepdevsum) — see categoryFilterButton's own comment.");

    const register = new summitRegistrationPage(page, registerData);

    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');
    await reactivateSummitEvent(registerData?.EventName);
    await verifyEventAvailabilityAndDate(page, register, registerData);

    await test.step('Verify the Category button has no active state and no count badge before selecting anything', async () => {
      await expect(register.categoryFilterButtonElement, 'Category button should not carry the active class before any selection').not.toHaveClass(/se-fdrop-btn_active/);
      await expect(register.categoryFilterBadge, 'No count badge should be visible before any selection').not.toBeVisible();
    });

    await test.step('Select one category and verify the active state and badge count appear', async () => {
      await applyCategoryFilter(register, 'Educational');

      await expect(register.categoryFilterButtonElement, 'Category button should carry the active class once a category is selected').toHaveClass(/se-fdrop-btn_active/);
      await expect(register.categoryFilterBadge, 'Count badge should show 1 after selecting one category').toHaveText('1');
    });

    await test.step('Select a second category and verify the badge count updates', async () => {
      // applyCategoryFilter leaves the checklist open (it doesn't auto-close
      // on selection — see clearCategoryFilter's own comment), so the second
      // option is already reachable without re-opening the dropdown.
      await register.categoryOption('Athletics').click();

      await expect(register.categoryFilterButtonElement, 'Category button should still carry the active class with multiple selections').toHaveClass(/se-fdrop-btn_active/);
      await expect(register.categoryFilterBadge, 'Count badge should show 2 after selecting a second category').toHaveText('2');
    });
  });

});
