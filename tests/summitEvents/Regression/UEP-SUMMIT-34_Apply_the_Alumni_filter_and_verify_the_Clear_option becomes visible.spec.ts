import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, getSummitRegistrationRows, applyAlumniFilter, clearCategoryFilter, usesNewFilterUI } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const freeEventData = testDataRows.find(row => row.Type?.trim() === 'FreeEvent');

const alumniEventData = {
    EventName: 'Alumni Event',
    eventDisplayName: 'Alumni Event - Chess Competition',
};

test.describe('Summit Events Filter Bar', () => {

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        await ensureSummitEventReady(alumniEventData.EventName);
        await ensureSummitEventReady(freeEventData?.EventName);
    });

    test('[UEP-SUMMIT-34] Verify clear option is visible once the filter is applied.', async ({ page }) => {

        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const alumniRegister = new summitRegistrationPage(page, alumniEventData);
        const freeEventRegister = new summitRegistrationPage(page, freeEventData);

        await test.step('Verify Alumni Event availability and navigate calendar to its date', async () => {

            await verifyEventAvailabilityAndDate(page, alumniRegister, alumniEventData);
            await expect(alumniRegister.eventDate).toBeVisible();
            await expect(alumniRegister.eventMonth).toBeVisible();
            await expect(alumniRegister.eventYear).toBeVisible();
        });

        await test.step('Apply the Alumni filter and verify the Clear option becomes visible', async () => {

            // The new Group-dropdown UI (ueptest/uepdevsum) has no observed "Clear"
            // control equivalent yet, so that assertion only runs against the
            // old pill + Apply flow (sptest) until the new UI's clear behavior is confirmed.
            if (!usesNewFilterUI()) {
                await expect(alumniRegister.clearFilterButton).not.toBeVisible();
            }

            await applyAlumniFilter(alumniRegister);

            if (!usesNewFilterUI()) {
                await expect(alumniRegister.clearFilterButton).toBeVisible();
            }
        });

        await test.step('Verify Alumni Event is displayed and Free Event Automation is not', async () => {

            await expect(alumniRegister.eventCard).toBeVisible();
            await expect(freeEventRegister.eventCard).not.toBeVisible();
        });

        // New Category-dropdown UI only (ueptest/uepdevsum) — "Public" is not a
        // real Filter_Category__c value any more, so there's no "Public" option
        // to switch to. Clearing the filter instead should bring every event
        // (Alumni included) back into view.
        if (usesNewFilterUI()) {
            await test.step('Clear the Category filter and verify other events are visible again', async () => {

                await clearCategoryFilter(alumniRegister);

                await expect(freeEventRegister.eventCard, 'Free Event Automation not visible after clearing the Category filter').toBeVisible();
                await expect(alumniRegister.eventCard, 'Alumni Event not visible after clearing the Category filter').toBeVisible();
            });
        }

    });

});
