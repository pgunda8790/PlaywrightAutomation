import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, cancelRegistration, clickRequiredEvent, verifyRegistration, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, selectNetworkingFormat, handleAlreadyRegisteredError, getSummitRegistrationRows, clickPayButtonWithRetry, matchSummitEventByName } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { loginSF } from '../../../utils/auth';
import { createFlowState } from '../../../utils/flowStateManager';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL } from '../../../utils/apiHelper';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'FreeEventWithDonation');

const flow = createFlowState('summitFreeWithDonationFlowState.json');

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('[UEP-SUMMIT-01] Summit Event needs to  created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        flow.markPassed('eventCreated');
    });

    test('[UEP-SUMMIT-36][UEP-SUMMIT-61] Summit Free Event Registration', async ({ page,context}) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);

        await test.step('Fill Attendee Registration details', async () => {

            await reactivateSummitEvent(registerData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, registerData);
            await expect(register.eventDate).toBeVisible();
            await expect(register.eventMonth).toBeVisible();
            await expect(register.eventYear).toBeVisible();
            await openRegistrationForm(page, register);
            await register.firstName.fill(String(registerData.FirstName));
            await register.lastName.fill(String(registerData.LastName));
            await register.email.fill(String(registerData.Email));
           // await selectNetworkingFormat(page, register);
            await completeYourInformationStep(register, registerData);

            // Tickets isn't always the next step for every event type (see
            // passTicketsStep's own comment) — only click through it if it's
            // actually what we landed on.
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }

            await register.donationAmount.click();
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, registerData);

        });

        await test.step('Fill the card details', async () => {

            await page.mouse.wheel(0, 300); // scrolls down 300px
            await register.cardNumber.scrollIntoViewIfNeeded();
            await register.cardNumber.click();
            await register.cardNumber.fill(registerData.cardNumber);
            await register.expiryDate.fill(registerData.expiryDate);
            await register.cvc.fill(String(registerData.cvc));
            await clickPayButtonWithRetry(page, register);

        });

        await test.step('Verify the event confirmation', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            await expect(register.paymentoptionalDonation).toBeVisible();
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'Registration verification failed').toBe(true);

        });

        flow.markPassed('test1');

    });

    test('[UEP-SUMMIT-03][UEP-SUMMIT-33] Cancel the registration for Attendee', async ({ page,context }) => {
            test.skip(!flow.hasPassed('test1'), 'Skipping: Test 1 did not pass');

            const summitSF = new summitEventSF(page,registerData);

            await test.step('Login to SalesForce', async () => {

                await loginSF(page);
                await page.waitForLoadState('domcontentloaded');
                await page.waitForTimeout(5000);
                await expect(async () => {
                    await summitSF.appLauncher.click();
                    await expect(summitSF.appSearch).toBeVisible({ timeout: 3000 });
                }).toPass({ timeout: 15000 });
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
                // Confirms we've actually landed on the "Summit Events All" list
                // view before clickRequiredEvent (next step) navigates onward —
                // this used to wait on printableView for the same reason, but
                // that control only exists inside the unopened "List View
                // Controls" menu and was never actually visible, so it timed
                // out even once the list had fully loaded. This heading is the
                // page's own title for this exact list view, directly visible
                // with nothing to open first.
                await summitSF.summitEventsAllHeading.waitFor({ state: 'visible', timeout: 10000 });

            });

            await test.step('open event and cancel the registration for Attendee', async () => {

                await page.waitForLoadState('domcontentloaded');
                await clickRequiredEvent(page,registerData);
                await page.waitForLoadState('domcontentloaded');
                await summitSF.summitEventRegistration.click({ timeout: 5000 });
                const evrLink = await summitSF.getEVRLinkByName(registerData.FirstName,registerData.LastName);
                await evrLink.click();
                const [newPage] = await Promise.all([
                       context.waitForEvent('page'),
                       summitSF.cancelRegistrationLink.click(),
                       ]);

                const summitCancel = new summitEventSF(newPage, registerData);

                await newPage.waitForLoadState('domcontentloaded');

                // [UEP-SUMMIT-03] "Cancel Review Page" is this public
                // confirmation page the Experience Cancel Link opens — not a
                // Salesforce-admin edit screen (confirmed live 2026-11-04:
                // no inline-edit UI for these fields exists on the
                // Summit_Events__c record page at all). Verifies the
                // configured Event_Cancel_Review_Title__c/Description__c
                // actually render here, before the button below completes
                // the cancellation.
                await test.step('[UEP-SUMMIT-03] Verify the Cancel Review Page title/description render on the public confirmation page', async () => {
                    const accessToken = await getSFAccessToken();
                    const events = await runSOQL(
                        `SELECT Id, Name, Event_Name__c, Event_Cancel_Review_Title__c, Event_Cancel_Review_Description__c FROM Summit_Events__c`,
                        accessToken
                    );
                    const matchedEvent = matchSummitEventByName(events, registerData!.EventName);
                    expect(matchedEvent, `Event "${registerData!.EventName}" not found in Salesforce`).toBeTruthy();

                    const expectedTitle = matchedEvent.Event_Cancel_Review_Title__c;
                    const expectedDescriptionText = String(matchedEvent.Event_Cancel_Review_Description__c ?? '')
                        .replace(/<[^>]*>/g, ' ')
                        .replace(/\s+/g, ' ')
                        .trim();

                    const pageText = await newPage.locator('body').innerText();
                    expect(pageText, `Cancel Review page should display the configured Title ("${expectedTitle}")`).toContain(expectedTitle);
                    if (expectedDescriptionText) {
                        expect(pageText, 'Cancel Review page should display the configured Description text').toContain(expectedDescriptionText);
                    }
                });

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