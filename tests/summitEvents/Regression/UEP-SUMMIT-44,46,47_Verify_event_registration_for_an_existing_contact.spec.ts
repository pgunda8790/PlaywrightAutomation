import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, checkPersonAccountExists, findMatchingPersonAccount, verifyPersonAccountCreatedOrTagged, verifyRegistrationLinkedToExistingPersonAccount, verifyNoDuplicatePersonAccountsForEmail, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, verifyRegistration, getSummitRegistrationRows, verifyEventMetadataAssociatedWithContact, verifyCreatedAuditFields } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const testDataRows = getSummitRegistrationRows();
const baseRegisterData = testDataRows.find(row => row.Type?.trim() === 'FreeEventWithDonation');

// Second registration reuses the same Email + Last Name but a nickname-style
// First Name (same first-3-char prefix, e.g. "Rob" -> "Robby") — enough to
// read as "the same person" under a different spelling, which is exactly what
// Person Account Rule 3 (Email + fuzzy FirstName + LastName) in
// findMatchingPersonAccount is designed to catch.
const secondFirstName = `${baseRegisterData?.FirstName}zz`;
const secondRegisterData = { ...baseRegisterData, FirstName: secondFirstName };

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(baseRegisterData?.EventName);
    });

    test('[UEP-SUMMIT-01] Summit Event needs to  created', async () => {
        await ensureSummitEventReady(baseRegisterData?.EventName);
    });

    test('[UEP-SUMMIT-44][UEP-SUMMIT-46][UEP-SUMMIT-47] Verify event registration for an existing contact', async ({ page }) => {

        await cancelExistingRegistrationIfPresent(baseRegisterData);
        await page.goto(process.env.summitEventUrl!);
        await page.waitForLoadState('domcontentloaded');

        const register = new summitRegistrationPage(page, baseRegisterData);
        const { exists: accountExistedBefore, accountId: existingAccountId } = await checkPersonAccountExists(baseRegisterData);

        let firstRegistrationAccountId: string | null = null;

        await test.step('Register the attendee without selecting a donation amount', async () => {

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

            await expect(register.donationAmount).toBeVisible();
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, baseRegisterData);

        });

        await test.step('Verify the first registration confirmation', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            await expect(register.paymentoptionalDonation).not.toBeVisible();
            const isRegistered = await verifyRegistration(baseRegisterData);
            expect(isRegistered, 'First registration verification failed').toBe(true);

        });

        await test.step('Verify the Person Account created/tagged for the first registration', async () => {

            const accountCreatedOrTagged = await verifyPersonAccountCreatedOrTagged(baseRegisterData, accountExistedBefore, existingAccountId);
            expect(accountCreatedOrTagged, 'Person Account creation/tagging verification failed for first registration').toBe(true);

            const matchAfterFirst = await findMatchingPersonAccount(baseRegisterData);
            expect(matchAfterFirst, 'Could not resolve the Person Account created by the first registration').not.toBeNull();
            firstRegistrationAccountId = matchAfterFirst!.accountId;

        });

        await test.step('Verify event metadata is associated with the Contact record and audit fields are recorded', async () => {

            const metadataLinked = await verifyEventMetadataAssociatedWithContact(baseRegisterData, firstRegistrationAccountId!);
            expect(metadataLinked, 'Event metadata not reachable from the Contact record for the first registration').toBe(true);

            const auditFieldsRecorded = await verifyCreatedAuditFields(baseRegisterData, firstRegistrationAccountId!);
            expect(auditFieldsRecorded, 'CreatedDate/CreatedBy audit fields missing for the first registration').toBe(true);

        });

        await test.step('Register again using the same email but a different first name', async () => {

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

            await expect(register.donationAmount).toBeVisible();
            await register.nextButton.click();
            await handleAlreadyRegisteredError(page, register, secondRegisterData);

        });

        await test.step('Verify the second registration confirmation', async () => {

            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 15000 });
            await expect(register.paymentoptionalDonation).not.toBeVisible();
            const isRegistered = await verifyRegistration(secondRegisterData);
            expect(isRegistered, 'Second registration verification failed').toBe(true);

        });

        await test.step('Verify the second registration links to the existing contact — no new/duplicate contact is created', async () => {

            await page.waitForTimeout(15000);
            expect(firstRegistrationAccountId, 'First registration never resolved a Person Account to compare against').not.toBeNull();

            const linkedToExisting = await verifyRegistrationLinkedToExistingPersonAccount(secondRegisterData, firstRegistrationAccountId!);
            expect(linkedToExisting, 'Second registration did not link to the existing Person Account, or a duplicate was created').toBe(true);

        });

        await test.step('[UEP-SUMMIT-46] Verify Salesforce has no more than one Person Account for this email', async () => {

            const noDuplicates = await verifyNoDuplicatePersonAccountsForEmail(baseRegisterData!.Email);
            expect(noDuplicates, 'More than one Person Account exists for the same email — duplicate was created').toBe(true);

        });

    });
});
