import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyEventAvailabilityAndDate, getSummitRegistrationRows, applyCategoryFilter, clearCategoryFilter, usesNewFilterUI } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const freeEventData = testDataRows.find(row => row.Type?.trim() === 'FreeEvent');
const paidEventData = testDataRows.find(row => row.Type?.trim() === 'PaidEvent');

const alumniEventData = {
    EventName: 'Alumni Event',
    eventDisplayName: 'Alumni Event - Chess Competition',
};

// Three (event, category) pairs spanning distinct Filter_Category__c values —
// each proving the same thing a single Alumni-vs-Free pair used to: pick ONE
// category and its own event shows while the others hide. Reuses events other
// specs already set up (Free/Paid Event Automation) rather than inventing new
// ones — only their Filter_Category__c value matters for this test. Confirmed
// live 2026-09-30: "Young Alumni"/"Educational"/"Social" are all real,
// currently-active checkboxes in this dropdown (unlike "All-Alumni", which
// used to be Alumni Event's value but had been dropped from the active
// picklist entirely).
const categoryScenarios = [
    { eventData: alumniEventData, category: 'Young Alumni' },
    { eventData: freeEventData, category: 'Educational' },
    { eventData: paidEventData, category: 'Social' },
];

test.describe('Summit Events Filter Bar', () => {

    // Guaranteed to run once after every test in this file regardless of
    // pass/fail — an inline call at the end of a test never runs if an
    // earlier step in that same test throws, which is why events were
    // previously found still Active after a run with a failure partway
    // through. Drafts every event this file touches (all of
    // categoryScenarios), not just whichever one the old-UI test used.
    test.afterAll(async () => {
        for (const { eventData } of categoryScenarios) {
            await markSummitEventDraft(eventData?.EventName);
        }
    });

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        for (const { eventData } of categoryScenarios) {
            await ensureSummitEventReady(eventData?.EventName);
        }
    });

    // Old pill+Apply UI (sptest) has no per-category picker — just a single
    // fixed "Alumni" toggle — so this keeps the original single Alumni-vs-Free
    // check unchanged rather than looping it over categories it can't select.
    test('[UEP-SUMMIT-34] Verify clear option is visible once the Alumni filter is applied (old UI).', async ({ page }) => {

        test.skip(usesNewFilterUI(), 'Old pill+Apply UI only — see the new-UI parameterized version below.');

        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const alumniRegister = new summitRegistrationPage(page, alumniEventData);
        const freeEventRegister = new summitRegistrationPage(page, freeEventData);

        await test.step('Verify Alumni Event availability and navigate calendar to its date', async () => {

            await reactivateSummitEvent(alumniEventData.EventName);
            await verifyEventAvailabilityAndDate(page, alumniRegister, alumniEventData);
            await expect(alumniRegister.eventDate).toBeVisible();
            await expect(alumniRegister.eventMonth).toBeVisible();
            await expect(alumniRegister.eventYear).toBeVisible();
        });

        await test.step('Apply the Alumni filter and verify the Clear option becomes visible', async () => {
            await expect(alumniRegister.clearFilterButton).not.toBeVisible();
            await applyCategoryFilter(alumniRegister, 'Young Alumni');
            await expect(alumniRegister.clearFilterButton).toBeVisible();
        });

        await test.step('Verify Alumni Event is displayed and Free Event Automation is not', async () => {
            await expect(alumniRegister.eventCard).toBeVisible();
            await expect(freeEventRegister.eventCard).not.toBeVisible();
        });

    });

    // New Category-checklist UI (ueptest/uepdevsum, and per confirmation
    // 2026-09-30 the only UI live in any sandbox now) — parameterized over 3
    // distinct categories/events so each iteration proves both "selecting a
    // category shows its own event" and "hides the other two", not just one
    // hardcoded Alumni-vs-Free pair.
    for (const { eventData, category } of categoryScenarios) {
        test(`[UEP-SUMMIT-34] Apply the "${category}" filter, verify it shows its event and hides the others, and Clear resets (new UI).`, async ({ page }) => {

            test.skip(!usesNewFilterUI(), 'New Category-checklist UI only.');

            await page.goto(process.env.summitEventUrl!);
            await page.waitForLoadState('domcontentloaded');

            const targetRegister = new summitRegistrationPage(page, eventData);
            const otherScenarios = categoryScenarios.filter(s => s.eventData !== eventData);
            const otherRegisters = otherScenarios.map(s => new summitRegistrationPage(page, s.eventData));

            await test.step(`Verify ${eventData?.EventName} availability and navigate calendar to its date`, async () => {
                await reactivateSummitEvent(eventData?.EventName);
                await verifyEventAvailabilityAndDate(page, targetRegister, eventData);
                await expect(targetRegister.eventDate).toBeVisible();
                await expect(targetRegister.eventMonth).toBeVisible();
                await expect(targetRegister.eventYear).toBeVisible();
            });

            await test.step(`Apply the "${category}" filter and verify the Clear option becomes visible`, async () => {
                await applyCategoryFilter(targetRegister, category);
                await expect(targetRegister.clearFilterButton).toBeVisible();
            });

            await test.step(`Verify ${eventData?.EventName} is displayed and the other-category events are not`, async () => {
                await expect(targetRegister.eventCard).toBeVisible();
                for (let i = 0; i < otherRegisters.length; i++) {
                    await expect(otherRegisters[i].eventCard, `${otherScenarios[i].eventData?.EventName} should be hidden while filtered to "${category}"`).not.toBeVisible();
                }
            });

            await test.step('Clear the Category filter and verify every event is visible again', async () => {
                await clearCategoryFilter(targetRegister);

                await expect(targetRegister.eventCard, `${eventData?.EventName} not visible after clearing the Category filter`).toBeVisible();
                for (let i = 0; i < otherRegisters.length; i++) {
                    await expect(otherRegisters[i].eventCard, `${otherScenarios[i].eventData?.EventName} not visible after clearing the Category filter`).toBeVisible();
                }
            });

        });
    }

});
