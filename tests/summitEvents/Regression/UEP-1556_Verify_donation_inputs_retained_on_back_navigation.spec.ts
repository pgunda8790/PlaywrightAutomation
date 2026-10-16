import { test, expect, Page, Locator } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
    openRegistrationForm,
    completeYourInformationStep,
    passTicketsStep,
    verifyEventAvailabilityAndDate,
    cancelExistingRegistrationIfPresent,
    handleAlreadyRegisteredError,
    clickPayButtonWithRetry,
    verifyRegistration,
    getSummitRegistrationRows,
    makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';
import { loginSF } from '../../../utils/auth';
import { getAccessToken, runSOQL } from '../../../utils/apiHelper';

/**
 * UEP-1556 — Donation inputs not retained on Previous/Back navigation
 * Fix delivered under UEP-2447 (wizard rehydrates prior-step state).
 *
 * Rewritten 2026-10-14 for the 2026-10 wizard redesign: Donation is now its
 * own standalone step (Your Information -> Tickets -> Donation -> Billing ->
 * Review -> Confirmation) instead of living inline on the attendee-info page,
 * and the former "Payment" step is now labeled "Billing". Confirmed live on
 * ueptest 2026-10-14 (see summitRegistrationPage.ts donationCommunity /
 * donationStepActive / paymentStep comments). Back from Billing now lands on
 * Donation (one step back), not on the old combined attendee+donation page.
 *
 * Target: Summit Events site — TEST_ENV=ueptest (sptest's events list was not
 * rendering any events as of 2026-10-14; re-point at sptest once confirmed
 * healthy again).
 * Run:    set TEST_ENV=ueptest && npx playwright test "tests/summitEvents/Regression/UEP-1556_Verify_donation_inputs_retained_on_back_navigation.spec.ts" --project=chromium
 *
 * Manual test case mapping (output/UEP-1556_test_cases.md):
 *   TC-001, TC-002, TC-003, TC-005, TC-006, TC-007, TC-008, TC-009, TC-012, TC-013
 * Not automated here: TC-010/TC-011 (min/max/decimal rules unconfirmed),
 *   TC-014 (refresh is out of scope per UEP-2447), TC-015–TC-017 (pending UEP-2448).
 * TC-013 is marked test.fixme() pending investigation of the new Billing
 * step's Stripe Payment Element (country selector + Link prompt now appear;
 * "Continue to Review" didn't advance past Billing in manual exploration) —
 * see the TC-013 test body for details.
 */

const testDataRows = getSummitRegistrationRows();
const baseRow = testDataRows.find(row => row.Type?.trim() === 'PaidAndDonationEvent');

if (!baseRow) {
    throw new Error('UEP-1556: no "PaidAndDonationEvent" row with execute=yes in summitEvents_test_data.xlsx');
}

// Suggested donation amounts rendered on the donation section (see UEP-SUMMIT-39).
const AMOUNT_A = '10';
const AMOUNT_B = '20';
const AMOUNT_C = '30';

// ---------------------------------------------------------------- helpers ---

function donationButton(page: Page, amount: string): Locator {
    return page.locator(`//button[contains(@class,'se-btn se-donation-amt') and text()='$${amount}']`);
}

const SELECTED = /se-donation-amt_selected/;

function money(text: string): number {
    return parseFloat(text.replace(/[^0-9.]/g, ''));
}

/**
 * Opens the event, fills attendee details, clicks through Your Information
 * and Tickets, and leaves the user on the dedicated Donation step with the
 * amount picker already revealed (post-2026-10 wizard redesign — see the
 * file-header comment).
 */
async function openFormAndFillAttendee(page: Page, data: any): Promise<summitRegistrationPage> {
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, data);

    await test.step('Navigate to the event and open the registration form', async () => {
        await verifyEventAvailabilityAndDate(page, register, data);
        await register.eventCard.scrollIntoViewIfNeeded();
        await openRegistrationForm(page, register);
    });

    await test.step('Fill attendee details and advance to the Donation step', async () => {
        await register.firstName.fill(String(data.FirstName));
        await register.lastName.fill(String(data.LastName));
        await register.email.fill(String(data.Email));
        await completeYourInformationStep(register, data);

        // Tickets isn't always the next step for every event type (see
        // passTicketsStep's own comment) — only click through it if it's
        // actually what we landed on.
        if (await register.ticketsStepActive.isVisible().catch(() => false)) {
            await passTicketsStep(register);
        }

        await expect(register.donationStepActive).toBeVisible();
    });

    // The collapsed Donation step shows only a "No thank you" button — click
    // it to reveal the $0/$10/$20/$30/Other amount picker (UEP-SUMMIT-39/57).
    if (await register.donationCommunity.isVisible().catch(() => false)) {
        await register.donationCommunity.click();
    }

    return register;
}

/** Clicks Next and asserts the Billing step is reached. */
async function goToPayment(page: Page, register: summitRegistrationPage, data: any) {
    await register.nextButton.click();
    await handleAlreadyRegisteredError(page, register, data);
    await expect(register.paymentStep).toBeVisible();
}

/**
 * Clicks Back from Billing and asserts the Donation step is shown again.
 * (Back now moves one wizard step at a time — Billing -> Donation — rather
 * than returning to the old combined attendee+donation page.)
 */
async function goBack(register: summitRegistrationPage) {
    await register.backButton.click();
    await expect(register.donationStepActive).toBeVisible();
}

async function expectDonationOnPayment(register: summitRegistrationPage, amount: string) {
    await expect(register.paymentoptionalDonation).toHaveText(new RegExp(`^\\$${amount}(\\.00)?$`));

    const eventFee = money(await register.paymentEventFee.innerText());
    const additional = money(await register.paymentAdditionalEventFee.innerText());
    const donation = money(await register.paymentoptionalDonation.innerText());
    const total = money(await register.paymenttotal.innerText());

    expect(total, `Total ($${total}) must equal Event Fee + Additional Fee + Donation`).toBeCloseTo(eventFee + additional + donation, 2);
}

// ------------------------------------------------------------------ suite ---

test.describe('[UEP-1556] Donation inputs retained on Back navigation', () => {

    test.beforeAll(async () => {
        await ensureSummitEventReady(baseRow.EventName);
        await reactivateSummitEvent(baseRow.EventName);
    });

    test.afterAll(async () => {
        await markSummitEventDraft(baseRow.EventName);
    });

    test.beforeEach(async () => {
        await cancelExistingRegistrationIfPresent(baseRow);
    });

    test('[UEP-1556][TC-001] Predefined donation amount is retained after Back', async ({ page }) => {
        const register = await openFormAndFillAttendee(page, baseRow);

        await test.step(`Select $${AMOUNT_A} and go to Payment`, async () => {
            await donationButton(page, AMOUNT_A).click();
            await expect(donationButton(page, AMOUNT_A)).toHaveClass(SELECTED);
            await goToPayment(page, register, baseRow);
        });

        await test.step('Click Back and verify the selection is retained', async () => {
            await goBack(register);
            await expect(donationButton(page, AMOUNT_A)).toHaveClass(SELECTED);
            await expect(donationButton(page, AMOUNT_B)).not.toHaveClass(SELECTED);
            await expect(donationButton(page, AMOUNT_C)).not.toHaveClass(SELECTED);
            await expect(register.otherDonation).not.toHaveClass(SELECTED);
        });
    });

    test('[UEP-1556][TC-002] Custom donation amount is retained after Back', async ({ page }) => {
        const register = await openFormAndFillAttendee(page, baseRow);
        const custom = '37.50';

        await test.step(`Select Other, enter $${custom} and go to Payment`, async () => {
            await register.otherDonation.click();
            await register.customDonationInput.fill(custom);
            await goToPayment(page, register, baseRow);
            await expect(register.paymentoptionalDonation).toHaveText(/^\$37\.50?$/);
        });

        await test.step('Click Back and verify Other + custom amount are retained', async () => {
            await goBack(register);
            await expect(register.otherDonation).toHaveClass(SELECTED);
            await expect(register.customDonationInput).toBeVisible();
            expect(money(await register.customDonationInput.inputValue())).toBeCloseTo(37.5, 2);
        });
    });

    test('[UEP-1556][TC-003] Donation survives a Back → Next round trip', async ({ page }) => {
        const register = await openFormAndFillAttendee(page, baseRow);

        await donationButton(page, AMOUNT_A).click();
        await goToPayment(page, register, baseRow);

        await test.step('Back then Next again', async () => {
            await goBack(register);
            await goToPayment(page, register, baseRow);
        });

        await test.step(`Payment step still shows a $${AMOUNT_A} donation and a correct total`, async () => {
            await expectDonationOnPayment(register, AMOUNT_A);
        });
    });

    test('[UEP-1556][TC-005] Changed amount after Back is applied (no stale value)', async ({ page }) => {
        const register = await openFormAndFillAttendee(page, baseRow);

        await donationButton(page, AMOUNT_A).click();
        await goToPayment(page, register, baseRow);
        await goBack(register);
        await expect(donationButton(page, AMOUNT_A)).toHaveClass(SELECTED);

        await test.step(`Change donation from $${AMOUNT_A} to $${AMOUNT_C}`, async () => {
            await donationButton(page, AMOUNT_C).click();
            await goToPayment(page, register, baseRow);
            await expectDonationOnPayment(register, AMOUNT_C);
        });

        await test.step('Back again: only the new amount is selected', async () => {
            await goBack(register);
            await expect(donationButton(page, AMOUNT_C)).toHaveClass(SELECTED);
            await expect(donationButton(page, AMOUNT_A)).not.toHaveClass(SELECTED);
        });
    });

    test('[UEP-1556][TC-006] Switch from predefined to custom amount after Back', async ({ page }) => {
        const register = await openFormAndFillAttendee(page, baseRow);

        await donationButton(page, AMOUNT_A).click();
        await goToPayment(page, register, baseRow);
        await goBack(register);

        await test.step('Choose Other and enter $15', async () => {
            await register.otherDonation.click();
            await register.customDonationInput.fill('15');
            await goToPayment(page, register, baseRow);
            await expectDonationOnPayment(register, '15');
        });

        await test.step('Back again: Other/$15 retained, predefined not selected', async () => {
            await goBack(register);
            await expect(register.otherDonation).toHaveClass(SELECTED);
            expect(money(await register.customDonationInput.inputValue())).toBeCloseTo(15, 2);
            await expect(donationButton(page, AMOUNT_A)).not.toHaveClass(SELECTED);
        });
    });

    test('[UEP-1556][TC-007] Switch from custom to predefined amount after Back', async ({ page }) => {
        const register = await openFormAndFillAttendee(page, baseRow);

        await register.otherDonation.click();
        await register.customDonationInput.fill('40');
        await goToPayment(page, register, baseRow);
        await goBack(register);

        await test.step(`Choose $${AMOUNT_B}`, async () => {
            await donationButton(page, AMOUNT_B).click();
            // Confirmed manually that switching custom -> predefined does take
            // effect on Billing — the test was just outrunning the component's
            // rerender. Wait for the click to actually register before
            // navigating away, same as TC-001/TC-005 do after a donationButton
            // click. Note: "Other" keeps its se-donation-amt_selected class for
            // a moment after $20 is clicked (confirmed live) even though $20 is
            // now the value that's actually submitted — so don't also assert
            // Other is deselected here; the later "Back again" step (after a
            // full navigation round trip) already checks that once it's settled.
            await expect(donationButton(page, AMOUNT_B)).toHaveClass(SELECTED);
            await goToPayment(page, register, baseRow);
            // Must be $20 only — not $40 and not $60 (custom + predefined added together)
            await expectDonationOnPayment(register, AMOUNT_B);
        });

        await test.step(`Back again: $${AMOUNT_B} selected, Other not selected`, async () => {
            await goBack(register);
            await expect(donationButton(page, AMOUNT_B)).toHaveClass(SELECTED);
            await expect(register.otherDonation).not.toHaveClass(SELECTED);
        });
    });

    test('[UEP-1556][TC-008] Removing the donation after Back removes it from Payment', async ({ page }) => {
        const register = await openFormAndFillAttendee(page, baseRow);

        await donationButton(page, AMOUNT_A).click();
        await goToPayment(page, register, baseRow);
        await goBack(register);

        await test.step('Select $0 (no donation)', async () => {
            await donationButton(page, '0').click();
            await goToPayment(page, register, baseRow);
            await expect(register.paymentoptionalDonation).not.toBeVisible();
        });
    });

    test('[UEP-1556][TC-009] No donation selected: Back shows no amount selected', async ({ page }) => {
        const register = await openFormAndFillAttendee(page, baseRow);

        await goToPayment(page, register, baseRow);
        await expect(register.paymentoptionalDonation).not.toBeVisible();

        await test.step('Back: nothing pre-selected', async () => {
            await goBack(register);
            for (const amt of [AMOUNT_A, AMOUNT_B, AMOUNT_C]) {
                await expect(donationButton(page, amt)).not.toHaveClass(SELECTED);
            }
            await expect(register.otherDonation).not.toHaveClass(SELECTED);
        });
    });

    test('[UEP-1556][TC-012] Attendee details are retained along with the donation', async ({ page }) => {
        const register = await openFormAndFillAttendee(page, baseRow);

        await donationButton(page, AMOUNT_B).click();
        await goToPayment(page, register, baseRow);

        await test.step('Back once to Donation: selection retained', async () => {
            await goBack(register);
            await expect(donationButton(page, AMOUNT_B)).toHaveClass(SELECTED);
        });

        // Attendee details and donation now live on different wizard steps
        // (Your Information vs Donation) — walking Back the rest of the way
        // confirms both pieces of state independently survive the same
        // backward navigation, not just whichever is on the current step.
        await test.step('Back twice more to Your Information: attendee details retained', async () => {
            await register.backButton.click(); // Donation -> Tickets
            await register.backButton.click(); // Tickets -> Your Information
            await expect(register.yourInformationStepActive).toBeVisible();
            await expect(register.firstName).toHaveValue(String(baseRow.FirstName));
            await expect(register.lastName).toHaveValue(String(baseRow.LastName));
            // The Email field normalizes to lowercase on re-render after Back
            // navigation (confirmed live 2026-10-14) — compare case-insensitively
            // so the test tracks retention of the value, not its casing.
            await expect(register.email).toHaveValue(String(baseRow.Email).toLowerCase());
        });
    });

    // Resolved 2026-10-14: the Billing step's card entry now ends in
    // "Continue to Review" (not "Pay $...") — Pay itself moved to a separate
    // Review step showing the full order summary (confirmed live: the
    // "Complete registration" button doesn't exist here; Review's final
    // button still reads "Pay $<total>"). clickPayButtonWithRetry was updated
    // to click "Continue to Review" first when present, and to skip the old
    // Stripe Card Element's billing-country/ZIP selects (gone in the new
    // unified Payment Element) — verified end-to-end on ueptest, including
    // the Salesforce fee/payment record checks below.
    test('[UEP-1556][TC-013] E2E: edited donation after Back is charged and stored in Salesforce', async ({ page, context }) => {
        // Unique email so the registration and its fee records are unambiguous
        const data = { ...baseRow, Email: makeUniqueEmail(baseRow.Email) };
        const register = await openFormAndFillAttendee(page, data);

        await test.step(`Select $${AMOUNT_A}, Back, change to $${AMOUNT_B}`, async () => {
            await donationButton(page, AMOUNT_A).click();
            await goToPayment(page, register, data);
            await goBack(register);
            await donationButton(page, AMOUNT_B).click();
            await goToPayment(page, register, data);
            await expectDonationOnPayment(register, AMOUNT_B);
        });

        const expectedTotal = money(await register.paymenttotal.innerText());

        await test.step('Pay with Stripe test card', async () => {
            await page.mouse.wheel(0, 300);
            await register.cardNumber.scrollIntoViewIfNeeded();
            await register.cardNumber.click();
            await register.cardNumber.fill(String(data.cardNumber));
            await register.expiryDate.fill(String(data.expiryDate));
            await register.cvc.click();
            await register.cvc.fill(String(data.cvc));
            await register.cvc.blur();
            await clickPayButtonWithRetry(page, register);
            await expect(register.eventConfirmationMessage).toBeVisible();
        });

        await test.step('Verify registration exists in Salesforce', async () => {
            expect(await verifyRegistration(data), 'Registration not found in Salesforce').toBe(true);
        });

        await test.step(`Log into Salesforce (loginSF) and verify the donation fee = $${AMOUNT_B} and payment = $${expectedTotal}`, async () => {
            const sfPage = await context.newPage();
            await loginSF(sfPage);
            const token = await getAccessToken(sfPage);

            const [reg] = await runSOQL(
                `SELECT Id FROM Summit_Events_Registration__c
                 WHERE Registrant_Email__c = '${data.Email.trim().toLowerCase()}' AND Status__c = 'Registered'
                 ORDER BY CreatedDate DESC LIMIT 1`,
                token
            );
            expect(reg, 'Registration record not found via SOQL').toBeTruthy();

            const fees = await runSOQL(
                `SELECT Id, Event_Fee_Type__c, Event_Fee__c FROM Summit_Events_Fee__c WHERE Event_Registration__c = '${reg.Id}'`,
                token
            );
            console.log(`UEP-1556 fee records: ${JSON.stringify(fees.map((f: any) => ({ type: f.Event_Fee_Type__c, amount: f.Event_Fee__c })))}`);

            const donationFees = fees.filter((f: any) => /donation/i.test(String(f.Event_Fee_Type__c)));
            const donationTotal = donationFees.reduce((sum: number, f: any) => sum + Number(f.Event_Fee__c || 0), 0);

            expect(donationFees.length, 'Expected exactly one donation fee record').toBe(1);
            expect(donationTotal, `Stored donation must be the edited $${AMOUNT_B}, not the original $${AMOUNT_A}`).toBeCloseTo(Number(AMOUNT_B), 2);

            const payments = await runSOQL(
                `SELECT Id, Payment_Status__c, Payment_Amount__c FROM Summit_Events_Payment__c WHERE Event_Registration__c = '${reg.Id}'`,
                token
            );
            expect(payments.length, 'Expected exactly one payment record').toBe(1);
            expect(payments[0].Payment_Status__c).toBe('Received');
            expect(Number(payments[0].Payment_Amount__c)).toBeCloseTo(expectedTotal, 2);

            await sfPage.close();
        });
    });
});
