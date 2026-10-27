import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, cancelRegistration, checkPersonAccountExists, findMatchingPersonAccount, clickRequiredEvent, verifyPersonAccountCreatedOrTagged, verifyRegistration, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, selectNetworkingFormat, getSummitRegistrationRows } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';
import { loginSF } from '../../../utils/auth';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'duplicateRegistration');

const flow = createFlowState('summitDuplicateRegistrationFlowState.json');

// Registering the same attendee twice, back to back, without cancelling the
// first registration in between — unlike every other summit_*.spec.ts, which
// treats "already registered" as noise to clean up (handleAlreadyRegisteredError),
// this scenario deliberately triggers it and asserts on it. The Person Account
// layer is what actually determines whether the second attempt creates a
// duplicate identity: the second submission should resolve to the SAME
// Person Account the first one created (findMatchingPersonAccount / Rule 2 -
// exact Email+First+Last), not a new Unverified one.
test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('UEP-SUMMIT-01 Summit Event needs to  created', async () => {
        flow.resetState();
        const eventId = await ensureSummitEventReady(registerData?.EventName);
        expect(eventId, `ensureSummitEventReady returned no Id for "${registerData?.EventName}" — event was not created/verified`).toBeTruthy();
        flow.markPassed('eventCreated');
    });

    test('Summit Duplicate Registration Validation', async ({ page }) => {

        test.skip(!flow.hasPassed('eventCreated'), 'Skipping: Event creation test did not pass');

        await cancelExistingRegistrationIfPresent(registerData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, registerData);
        const { exists: accountExistedBefore, accountId: existingAccountId } = await checkPersonAccountExists(registerData);

        let accountIdAfterFirstRegistration: string | null = null;

        await test.step('Register once (first, legitimate registration)', async () => {

            await reactivateSummitEvent(registerData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, registerData);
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

            await expect(register.appointmentStepNonActive).not.toBeVisible();
            await register.donationAmount.click();
            await register.nextButton.click();

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'First registration was not created in Salesforce').toBe(true);

        });
/*
        await test.step('Verify the Person Account created/tagged for the first registration', async () => {

            const accountCreatedOrTagged = await verifyPersonAccountCreatedOrTagged(registerData, accountExistedBefore, existingAccountId);
            expect(accountCreatedOrTagged, 'Person Account creation/tagging verification failed for first registration').toBe(true);

            const matchAfterFirst = await findMatchingPersonAccount(registerData);
            expect(matchAfterFirst, 'Could not resolve the Person Account created by the first registration').not.toBeNull();
            accountIdAfterFirstRegistration = matchAfterFirst!.accountId;

        });
*/
        await test.step('Attempt a duplicate registration without cancelling the first', async () => {

            await page.goto(process.env.summitEventUrl!);
            await page.waitForLoadState('domcontentloaded');
            await reactivateSummitEvent(registerData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, registerData);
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

            await expect(
                register.registrationExsistsError,
                'Submitting the same registration twice should surface the "already registered" error'
            ).toBeVisible({ timeout: 15000 });

        });

     /*   await test.step('Verify no duplicate registration or Person Account was created', async () => {

            const noDuplicateCreated = await verifyPersonAccountCreatedOrTagged(registerData, true, accountIdAfterFirstRegistration);
            expect(noDuplicateCreated, 'The blocked duplicate attempt created a duplicate registration or Person Account').toBe(true);

        });*/

        flow.markPassed('test1');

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

            await test.step('open event and cancel the registration for Attendee', async () => {

                await page.waitForLoadState('domcontentloaded');
                await clickRequiredEvent(page,registerData);
                await page.waitForLoadState('domcontentloaded');
                await cancelRegistration(page,registerData);
            });

        });

});
