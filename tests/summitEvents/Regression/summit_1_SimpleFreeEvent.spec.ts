import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { cancelRegistration, checkPersonAccountExists, clickRequiredEvent, verifyPersonAccountCreatedOrTagged, findMatchingPersonAccount, deletePersonAccountById, verifyRegistration, verifyRegistrationCancelled, verifyEventAvailabilityAndDate, openRegistrationForm, completeYourInformationStep, passTicketsStep, cancelExistingRegistrationIfPresent, selectNetworkingFormat, handleAlreadyRegisteredError, getSummitRegistrationRows, makeUniqueEmail } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { loginSF } from '../../../utils/auth';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'FreeEvent');
const baseEmail = registerData?.Email;

const flow = createFlowState('summitFreeEventFlowState.json');

// Playwright spawns a brand-new worker process — re-running this module-level
// code — whenever an earlier test in this file fails and gets retried. Always
// regenerating the email here would disconnect later tests from the record a
// prior worker already created/registered in Salesforce, so reuse whatever
// email test1 persisted for this run; only test1's own first attempt (below)
// mints a fresh one.
if (baseEmail && registerData) {
    const persistedEmail = flow.getValue('registrationEmail');
    registerData.Email = typeof persistedEmail === 'string' ? persistedEmail : makeUniqueEmail(baseEmail);
}

let accountExistedBefore = false;
let existingAccountId: string | null = null;
// Only set when this run's registration created a brand-new Person Account
// (never when accountExistedBefore is true) — the cleanup test at the end
// deletes exactly this Id and nothing else.
let createdAccountId: string | null = null;

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('[UEP-SUMMIT-01] Summit Event needs to  created', async ({}, testInfo) => {
        if (testInfo.retry === 0) {
            flow.resetState();
            if (baseEmail && registerData) {
                registerData.Email = makeUniqueEmail(baseEmail);
                flow.setValue('registrationEmail', registerData.Email);
            }
        }
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        flow.markPassed('eventCreated');
    });

    test('[UEP-SUMMIT-36][UEP-SUMMIT-38]Summit Free Event Registration', async ({ page }) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);
        ({ exists: accountExistedBefore, accountId: existingAccountId } = await checkPersonAccountExists(registerData));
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
            //await selectNetworkingFormat(page, register);
            await completeYourInformationStep(register, registerData);
            await passTicketsStep(register);

            await register.donationAmount.click()
            await register.nextButton.click();
            await register.completeRegistrationButton.click();

        });

        await test.step('Verify the event confirmation', async () => {

            await handleAlreadyRegisteredError(page, register, registerData);
            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            await expect(register.paymentoptionalDonation).not.toBeVisible();
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'Registration verification failed').toBe(true);

        });

        flow.markPassed('test1');

    });

    test('[UEP-SUMMIT-14] Verify the Person Account Creation or tagged', async () => {
        test.skip(!flow.hasPassed('test1'), 'Skipping: Test 1 did not pass');

        const accountCreatedOrTagged = await verifyPersonAccountCreatedOrTagged(registerData, accountExistedBefore, existingAccountId);
        expect(accountCreatedOrTagged, 'Person Account creation/tagging verification failed').toBe(true);

        // Only capture for cleanup when this run created a NEW Person Account
        // — never when an existing one was matched/reused.
        if (!accountExistedBefore) {
            const match = await findMatchingPersonAccount(registerData);
            createdAccountId = match?.accountId ?? null;
        }

    });

    test('Cancel the registration for Attendee', async ({ page }) => {
            test.skip(!flow.hasPassed('test1'), 'Skipping: Test 1 did not pass');

            const summitSF = new summitEventSF(page,registerData);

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

            await test.step('[UEP-SUMMIT-54] open event and cancel the registration for Attendee', async () => {

                await page.waitForLoadState('domcontentloaded');
                await clickRequiredEvent(page,registerData);
                await page.waitForLoadState('domcontentloaded');
                await cancelRegistration(page,registerData);
            });

        });

    test('[UEP-SUMMIT-56] Verify the Registration Record status is updated to Cancelled once the event is cancelled', async () => {
        test.skip(!flow.hasPassed('test1'), 'Skipping: Test 1 did not pass');

        const isCancelled = await verifyRegistrationCancelled(registerData);
        expect(isCancelled, 'Registration record Status__c was not updated to "Cancelled"').toBe(true);

    });

    test('Cleanup: delete the dynamically-created Person Account', async () => {
        test.skip(!flow.hasPassed('test1'), 'Skipping: Test 1 did not pass');
        test.skip(!createdAccountId, 'Skipping: no dynamically-created Person Account Id was captured — nothing to delete');

        await deletePersonAccountById(createdAccountId, `summit_1_SimpleFreeEvent (${registerData?.Email})`);
    });

});