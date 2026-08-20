import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import { verifyNoPaymentCreatedOnFailedPayment, selectNetworkingFormat } from '../../../utils/summitHelpers/summitRegistrationHelper';

// This event's Instance_Start_Date__c has already passed, so it no longer appears on the
// public events-home listing (even though registration stays open until Instance_End_Date__c).
// We navigate straight to its registration URL instead of clicking through the homepage.
const instanceId = 'a3Rdi000000jp3BEAQ'; // "Paid Event Automation" / "Chess Competition"

const registerData = {
    FirstName: 'DeclineTest',
    LastName: 'PaymentUser',
    Email: `declinepaymenttest+${Date.now()}@bu.edu`,
    eventDisplayName: 'Paid Event Automation - Chess Competition',
};

test.describe('Summit Event Registration - declined payment', () => {

    test('Declined card must not create a Summit Events Payment record', async ({ page }) => {

        const register = new summitRegistrationPage(page, registerData);

        await page.goto(`https://bostonuniversity-b--sptest.sandbox.my.site.com/s/registerforevent?instanceId=${instanceId}`);
        await page.waitForLoadState('domcontentloaded');

        await test.step('Fill attendee details', async () => {

            await register.firstName.fill(registerData.FirstName);
            await register.lastName.fill(registerData.LastName);
            await register.email.fill(registerData.Email);
            //await selectNetworkingFormat(page, register);
            await register.otherDonation.click();
            await register.nextButton.click();

        });

        await test.step('Submit a declined test card', async () => {

            await expect(register.paymentStep).toBeVisible();
            await page.mouse.wheel(0, 300);
            await register.cardNumber.scrollIntoViewIfNeeded();
            await register.payButton.scrollIntoViewIfNeeded();
            await register.cardNumber.click();
            await register.cardNumber.fill('4000 0000 0000 0002'); // Stripe test card: always declined
            await register.expiryDate.fill('12/30');
            await register.cvc.fill('123');
            await register.payButton.click();

            await expect(register.paymentDeclinedError).toBeVisible({ timeout: 30000 });
            await expect(register.eventConfirmationMessage).not.toBeVisible();

        });

        await test.step('Verify no Summit Events Payment record was created', async () => {

            const noPaymentCreated = await verifyNoPaymentCreatedOnFailedPayment(registerData);
            expect(noPaymentCreated, 'A Payment record should not exist for a declined payment').toBe(true);

        });

    });

});
