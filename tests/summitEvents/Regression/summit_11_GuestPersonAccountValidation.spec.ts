import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { openRegistrationForm, completeYourInformationStep, passTicketsStep, addGuests, verifyRegistration, verifyGuestPersonAccountCreated, verifyEventAvailabilityAndDate, cancelExistingRegistrationIfPresent, handleAlreadyRegisteredError, getSummitRegistrationRows, makeUniqueName, makeUniqueEmail } from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { createFlowState } from '../../../utils/flowStateManager';

const testDataRows = getSummitRegistrationRows();
const registerData = testDataRows.find(row => row.Type?.trim() === 'GuestEventWithEmail');

const flow = createFlowState('summitGuestEventWithEmailFlowState.json');

// Originally ran against "Guest Registration Event", a pre-existing,
// hand-maintained event outside our automation's control (no matching
// "Summit Event Creation" row, so ensureSummitEventReady no-op'd for it) —
// switched 2026-09-29 to "Guest Event Automation" instead, the same
// self-healing event summit_5/Smoke already register guests against, after
// the original event was found with no active instance in Salesforce and no
// way for this suite to fix that itself. Trade-off: this spec no longer
// independently exercises that event's distinct 3-question/"+Add Guest
// button" config. GuestDetails here now uses addGuests()'s 5-field
// "firstName,lastName,phone,relationship,email" format (this event's Guest
// Relationship question is Required__c) instead of addGuestsWithEmail()'s
// 3-field one.
//
// Three guests, each covering a distinct Person Account outcome (user
// request, 2026-09-29):
//  - Guest 1 (Priya Sharma) — complete, DYNAMIC email (makeUniqueEmail) —
//    proves a NEW Person Account gets created. A static email here would
//    only prove "correctly linked", since Salesforce re-tagging an existing
//    Person Account is indistinguishable from creating one without data
//    that's never existed before.
//  - Guest 2 (Lucas Tran) — complete, STATIC email, never stamped — proves
//    an EXISTING Person Account gets found and correctly linked. The first
//    run ever creates it (same as Guest 1 would); every run after that,
//    Salesforce should find and re-tag that same Account instead of minting
//    a new one — the "reuse is fine" case, same philosophy
//    verifyPersonAccountCreatedOrTagged already uses for the main registrant
//    elsewhere. verifyGuestPersonAccountCreated's existing complete-guest
//    check (registration -> Contact__c -> Account.IsPersonAccount, plus a
//    PersonEmail match) already covers this with no code changes — the
//    distinction from Guest 1 is purely in the test DATA (dynamic vs
//    static), not the assertion logic.
//  - Guest 3 (Noah Bennett) — incomplete, no email, DYNAMIC first name
//    (makeUniqueName) — proves NO Person Account gets linked. A static name
//    can't tell "correctly created nothing this run" apart from a stale
//    record left by an earlier run of the same static name.
//
// Dynamic values are persisted across worker retries via flow state, same
// pattern summit_1 uses for its registrant email, so a retry doesn't
// disconnect later checks from data an earlier attempt already created.
// Guest 1's dynamic email accepts an ongoing cost: every run mints one more
// orphaned Person Account nothing in this suite cleans up automatically
// (discussed with the user 2026-09-29 — deferred pending team input, not
// forgotten).
const guestBaseDetails = registerData?.GuestDetails;
const [guest1Base, guest2Base, guest3Base] = guestBaseDetails
    ? guestBaseDetails.split('|').map((g: string) => g.split(',').map((f: string) => f.trim()))
    : [undefined, undefined, undefined];
const newGuestBaseEmail = guest1Base?.[4];
const incompleteGuestBaseFirstName = guest3Base?.[0];

const guest1Fields = guest1Base ? [...guest1Base] : undefined;
const guest2Fields = guest2Base ? [...guest2Base] : undefined;
const guest3Fields = guest3Base ? [...guest3Base] : undefined;

function rebuildGuestDetails() {
    if (!registerData || !guest1Fields || !guest2Fields || !guest3Fields) return;
    registerData.GuestDetails = `${guest1Fields.join(',')}|${guest2Fields.join(',')}|${guest3Fields.join(',')}`;
}

function applyNewGuestEmail(email: string) {
    if (!guest1Fields) return;
    guest1Fields[4] = email;
    rebuildGuestDetails();
}

function applyIncompleteGuestFirstName(firstName: string) {
    if (!guest3Fields) return;
    guest3Fields[0] = firstName;
    rebuildGuestDetails();
}

if (registerData && guest1Fields && guest2Fields && guest3Fields) {
    const persistedEmail = flow.getValue('newGuestEmail');
    applyNewGuestEmail(typeof persistedEmail === 'string' ? persistedEmail : makeUniqueEmail(newGuestBaseEmail!));

    const persistedName = flow.getValue('incompleteGuestFirstName');
    applyIncompleteGuestFirstName(typeof persistedName === 'string' ? persistedName : makeUniqueName(incompleteGuestBaseFirstName!));
}

test.describe('Summit Event Registration for various types', () => {

    test.afterAll(async () => {
        await markSummitEventDraft(registerData?.EventName);
    });

    test('UEP-SUMMIT-01 Summit Event needs to  created', async ({}, testInfo) => {
        if (testInfo.retry === 0) {
            flow.resetState();
            if (registerData && guest1Fields && guest2Fields && guest3Fields) {
                const dynamicEmail = makeUniqueEmail(newGuestBaseEmail!);
                flow.setValue('newGuestEmail', dynamicEmail);
                applyNewGuestEmail(dynamicEmail);

                const dynamicName = makeUniqueName(incompleteGuestBaseFirstName!);
                flow.setValue('incompleteGuestFirstName', dynamicName);
                applyIncompleteGuestFirstName(dynamicName);
            }
        }
        await ensureSummitEventReady(registerData?.EventName);
        flow.markPassed('eventChecked');
    });

    test('Summit Guest Event Registration with Guest Email — new PA created for a fresh guest, existing PA linked for a repeat guest, no PA for an incomplete guest', async ({ page }) => {

        test.skip(!flow.hasPassed('eventChecked'), 'Skipping: Event check did not pass');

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
            await completeYourInformationStep(register, registerData);
            await handleAlreadyRegisteredError(page, register, registerData);

        });

        await test.step('Add 3 guests: fresh-email (new PA), repeat-email (existing PA linked), and incomplete (no PA)', async () => {

            await expect(register.guestStep).toBeVisible();
            await register.noOfGuests.click();
            await addGuests(page, registerData);
            await register.nextButton.click();

            // Tickets falls right after Guests for a guest-enabled event like
            // this one (confirmed live on "Guest Event Automation" —
            // see passTicketsStep's own comment) — only click through it if
            // it's actually what we landed on.
            if (await register.ticketsStepActive.isVisible().catch(() => false)) {
                await passTicketsStep(register);
            }

        });

        await test.step('Verify the event confirmation', async () => {

            // A complete guest's Person Account creation/linking can slow down
            // submission noticeably — generous timeout, same as summit_5/Smoke.
            await expect(register.eventConfirmationMessage).toBeVisible({ timeout: 30000 });
            const isRegistered = await verifyRegistration(registerData);
            expect(isRegistered, 'Registration verification failed').toBe(true);

            // Guest 1 (fresh email) and Guest 2 (repeat email) must each get a
            // correctly-linked Person Account (new vs reused — see the
            // top-of-file comment); Guest 3 (incomplete, no email) still gets
            // a registration record, just with no Contact/Person Account
            // linked to it.
            const guestOutcomeAsExpected = await verifyGuestPersonAccountCreated(registerData);
            expect(guestOutcomeAsExpected, 'Guest Person Account creation/skip verification failed').toBe(true);
        });

    });

});
