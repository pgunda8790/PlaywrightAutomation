import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, checkPersonAccountExists, findMatchingPersonAccount, deletePersonAccountById, verifyPersonAccountCreatedOrTagged, verifyNoDuplicatePersonAccountsForEmail, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, verifyRegistration, getSummitRegistrationRows, makeUniqueEmail, verifyEventMetadataAssociatedWithContact, verifyCreatedAuditFields } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const baseRegisterData = testDataRows.find(row => row.Type?.trim() === 'FreeEvent');

if (baseRegisterData?.Email) {
    baseRegisterData.Email = makeUniqueEmail(baseRegisterData.Email);
}

// Second registration reuses the exact same First + Last Name as the first,
// but a distinct email (derived from the already-unique first email, so the
// two can never collide on the same run-stamp). Every Person Account matching
// rule in findMatchingPersonAccount that fires without a BUID/Phone requires
// an exact PersonEmail match (Rules 2, 2.5, 3) — so a name-only match with a
// different email must NOT resolve to the first Person Account, and should
// instead create a second, independent one.
const secondRegisterData = baseRegisterData
    ? { ...baseRegisterData, Email: baseRegisterData.Email.replace('@', '_2@') }
    : baseRegisterData;

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(baseRegisterData?.EventName);
    });

    test('[UEP-SUMMIT-01] Summit Event needs to  created', async () => {
        await ensureSummitEventReady(baseRegisterData?.EventName);
    });

    test('[UEP-SUMMIT-49] Verify new contact is created when no match found and different email creates new contact even if name matches', async ({ page }) => {

        await cancelExistingRegistrationIfPresent(baseRegisterData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, baseRegisterData);

        let firstAccountId: string | null = null;
        let secondAccountId: string | null = null;

        await test.step('Verify no matching Person Account exists before the first registration', async () => {

            const { exists } = await checkPersonAccountExists(baseRegisterData);
            expect(exists, 'A Person Account already matched the freshly generated email — expected no match').toBe(false);

        });

        await test.step('Register the first attendee', async () => {

            await reactivateSummitEvent(baseRegisterData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, baseRegisterData);
            await openRegistrationForm(page, register);
            await register.firstName.fill(String(baseRegisterData.FirstName));
            await register.lastName.fill(String(baseRegisterData.LastName));
            await register.email.fill(String(baseRegisterData.Email));
            await completeYourInformationStep(register, baseRegisterData);

            // Tickets isn't always the next step for every event type (see
            // passTicketsStep's own comment) — only click through it if it's
            // actually what we landed on.
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }

            await register.donationAmount.click();
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, baseRegisterData);

        });

        await test.step('Verify the first registration confirmation', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            const isRegistered = await verifyRegistration(baseRegisterData);
            expect(isRegistered, 'First registration verification failed').toBe(true);

        });

        await test.step('Verify a new Person Account was created for the first registration', async () => {

            const accountCreated = await verifyPersonAccountCreatedOrTagged(baseRegisterData, false, null);
            expect(accountCreated, 'New Person Account creation verification failed for the first registration').toBe(true);

            const matchAfterFirst = await findMatchingPersonAccount(baseRegisterData);
            expect(matchAfterFirst, 'Could not resolve the Person Account created by the first registration').not.toBeNull();
            firstAccountId = matchAfterFirst!.accountId;

        });

        await test.step('Verify event metadata is associated with the Contact record and audit fields are recorded for the first registration', async () => {

            const metadataLinked = await verifyEventMetadataAssociatedWithContact(baseRegisterData, firstAccountId!);
            expect(metadataLinked, 'Event metadata not reachable from the Contact record for the first registration').toBe(true);

            const auditFieldsRecorded = await verifyCreatedAuditFields(baseRegisterData, firstAccountId!);
            expect(auditFieldsRecorded, 'CreatedDate/CreatedBy audit fields missing for the first registration').toBe(true);

        });

        await test.step('Verify the same name with a different email still has no matching Person Account', async () => {

            const { exists } = await checkPersonAccountExists(secondRegisterData);
            expect(exists, 'A name-only match (different email) incorrectly resolved to an existing Person Account').toBe(false);

        });

        await test.step('Register a second attendee with the same name but a different email', async () => {

            await page.goto(process.env.summitEventUrl!);
            await page.waitForLoadState('domcontentloaded');
            await reactivateSummitEvent(secondRegisterData?.EventName);
            await verifyEventAvailabilityAndDate(page, register, secondRegisterData);
            await openRegistrationForm(page, register);
            await register.firstName.fill(String(secondRegisterData.FirstName));
            await register.lastName.fill(String(secondRegisterData.LastName));
            await register.email.fill(String(secondRegisterData.Email));
            await completeYourInformationStep(register, secondRegisterData);

            // Tickets isn't always the next step for every event type (see
            // passTicketsStep's own comment) — only click through it if it's
            // actually what we landed on.
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }

            await register.donationAmount.click();
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, secondRegisterData);

        });

        await test.step('Verify the second registration confirmation', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            const isRegistered = await verifyRegistration(secondRegisterData);
            expect(isRegistered, 'Second registration verification failed').toBe(true);

        });

        await test.step('Verify a second, independent Person Account was created for the different email', async () => {

            const accountCreated = await verifyPersonAccountCreatedOrTagged(secondRegisterData, false, null);
            expect(accountCreated, 'New Person Account creation verification failed for the second registration').toBe(true);

            const matchAfterSecond = await findMatchingPersonAccount(secondRegisterData);
            expect(matchAfterSecond, 'Could not resolve the Person Account created by the second registration').not.toBeNull();
            secondAccountId = matchAfterSecond!.accountId;

            expect(firstAccountId, 'First registration never resolved a Person Account to compare against').not.toBeNull();
            expect(secondAccountId, 'Second Person Account matched the first despite a different email — same-name match incorrectly reused the identity').not.toBe(firstAccountId);

        });

        await test.step('Verify event metadata is associated with the Contact record and audit fields are recorded for the second registration', async () => {

            const metadataLinked = await verifyEventMetadataAssociatedWithContact(secondRegisterData, secondAccountId!);
            expect(metadataLinked, 'Event metadata not reachable from the Contact record for the second registration').toBe(true);

            const auditFieldsRecorded = await verifyCreatedAuditFields(secondRegisterData, secondAccountId!);
            expect(auditFieldsRecorded, 'CreatedDate/CreatedBy audit fields missing for the second registration').toBe(true);

        });

        await test.step('Verify Salesforce has exactly one Person Account per email — no cross-contamination between the two', async () => {

            const noDuplicatesFirst = await verifyNoDuplicatePersonAccountsForEmail(baseRegisterData!.Email);
            expect(noDuplicatesFirst, 'More than one Person Account exists for the first email').toBe(true);

            const noDuplicatesSecond = await verifyNoDuplicatePersonAccountsForEmail(secondRegisterData!.Email);
            expect(noDuplicatesSecond, 'More than one Person Account exists for the second email').toBe(true);

        });

        await test.step('Cleanup: delete the dynamically-created Person Accounts', async () => {

            // Both firstAccountId and secondAccountId were only ever set after
            // checkPersonAccountExists confirmed no pre-existing match — so
            // both are guaranteed to be freshly created by this run, never a
            // pre-existing/reused record.
            await deletePersonAccountById(firstAccountId, `UEP-SUMMIT-49 first registration (${baseRegisterData?.Email})`);
            await deletePersonAccountById(secondAccountId, `UEP-SUMMIT-49 second registration (${secondRegisterData?.Email})`);

        });

    });
});
