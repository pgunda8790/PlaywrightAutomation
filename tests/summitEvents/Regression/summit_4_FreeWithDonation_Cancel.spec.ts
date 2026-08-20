import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { clickRequiredEvent, verifyRegistration, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { loginSF } from '../../../utils/auth';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'FreeEventWithDonation');

const flow = createFlowState('summitFreeWithDonationFlowState.json');

test.describe('Summit Event Registration for various types', () => {

    test('[UEP-SUMMIT-03] Configure CANCEL Review Page in Event', async ({ page, context }) => {
            test.skip(!flow.hasPassed('test1'), 'Skipping: Test 1 did not pass');

            const summitSF = new summitEventSF(page, registerData);

            await test.step('Login to SalesForce', async () => {

                await loginSF(page);
                await page.waitForLoadState('domcontentloaded');
                await page.waitForTimeout(5000);
                await summitSF.appLauncher.click();
            });

            await test.step('Navigate to SummitEventsTab', async () => {

                await summitSF.appSearch.fill("Summit");
                await summitSF.summitEvents.first().click();
                await summitSF.summitEventsTab.waitFor({ state: 'visible', timeout: 30000 });
                await summitSF.summitEventsTab.click();
                await page.waitForTimeout(3000);
                await summitSF.recentView.waitFor({ state: 'visible', timeout: 10000 });
                await page.waitForTimeout(1000);
                await summitSF.recentView.click();
                await page.waitForLoadState('domcontentloaded');
                await summitSF.all.click();
                await summitSF.printableView.waitFor({ state: 'visible', timeout: 10000 });

            });

            await test.step('open event and cancel the registration for Attendee', async () => {

                await page.waitForLoadState('domcontentloaded');
                await clickRequiredEvent(page, registerData);
                await page.waitForLoadState('domcontentloaded');
                await summitSF.summitEventRegistration.click({ timeout: 5000 });
                const evrLink = await summitSF.getEVRLinkByName(registerData.FirstName, registerData.LastName);
                await evrLink.click();
                const [newPage] = await Promise.all([
                       context.waitForEvent('page'),
                       summitSF.cancelRegistrationLink.click(),
                       ]);

                const summitCancel = new summitEventSF(newPage, registerData);

                await newPage.waitForLoadState('domcontentloaded');
                await summitCancel.cancelRegistrationButton.click();
                await newPage.waitForLoadState('domcontentloaded');
                await summitCancel.cancelConfirmationtext.click();
                await newPage.waitForLoadState('domcontentloaded');
                await newPage.close();
                await page.waitForLoadState('domcontentloaded');
                const isRegistered = await verifyRegistration(registerData);
                expect(isRegistered, 'Registration verification failed').toBe(false);

            });

        });

});
