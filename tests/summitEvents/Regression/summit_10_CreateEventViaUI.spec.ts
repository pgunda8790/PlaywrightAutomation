import { test, expect, Page } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';

// Recorded via Playwright codegen against a live Summit Event "New" form in
// Lightning, then cleaned up (codegen captures every keystroke — e.g. typing
// "Test" one letter at a time — this keeps only each field's final value).
// NOTE: the recording stops right after "Donation Title" — it never clicks
// Save, so as written this fills the form but does not persist the record.

// codegen located these rich-text (Quill) fields by DOM position
// (flexipage-field:nth-child(N)), which broke live — the field order it
// captured didn't match this org's actual render order. Locating by the
// field's own label instead is robust regardless of position on the page.
async function fillRichTextByLabel(page: Page, labelText: string, value: string) {
  const editor = page
    .locator(`//label[normalize-space()='${labelText}']`)
    .locator('xpath=ancestor::*[contains(@class,"slds-form-element")][1]//div[contains(@class,"slds-rich-text-editor")]');
  await editor.locator('.slds-rich-text-area__content').click();
  await editor.locator('.ql-clipboard').fill(value);
}

test.describe('Summit Event Setup', () => {

  test('Create a new Summit Event via the Lightning UI', async ({ page }) => {
    test.setTimeout(0); // no timeout — stays open at the end for manual review

    await test.step('Login to SalesForce and open the Summit Events list', async () => {
      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(5000);
      await page.goto('https://bostonuniversity-b--ueptest.sandbox.lightning.force.com/lightning/o/Account/list');
      await page.getByRole('link', { name: 'Summit Events', exact: true }).click();
      await page.getByRole('button', { name: 'New' }).click();
    });

    await test.step('Fill basic event details', async () => {
      await page.getByRole('textbox', { name: 'Event Label' }).fill('TestEventTestEvent');
      await page.getByRole('textbox', { name: 'Event Name' }).fill('TestEvent');
      await page.getByRole('combobox', { name: 'Event Status' }).click();
      await page.getByRole('option', { name: 'Active', exact: true }).click();
      await page.getByRole('textbox', { name: 'Start Date', exact: true }).click();
      await page.getByRole('button', { name: '25' }).click();
      await page.getByRole('textbox', { name: 'End Date', exact: true }).click();
      await page.getByRole('button', { name: 'Next Month' }).click();
      await page.getByRole('button', { name: '25' }).click();
      await page.getByLabel('Group').getByRole('option', { name: 'Alumni' }).click();
      await page.getByLabel('Group').getByRole('button', { name: 'Move selection to Chosen' }).click();
    });

    await test.step('Fill location details', async () => {
      await page.getByRole('textbox', { name: 'Location Title' }).fill('Boston University');
      await page.getByRole('textbox', { name: 'Location Address' }).fill('Boston University');
    });

    await test.step('Fill description, short listing, footer and closed-registration text', async () => {
      // Rich-text (Quill) editors are filled via their hidden .ql-clipboard
      // input — the same trick codegen uses to simulate a paste, since a
      // plain .fill() on the visible editable area doesn't work reliably.
      await page.locator('.slds-rich-text-area__content').first().click();
      await page.locator('.ql-clipboard').fill(
        'The BU Summit Event is a collaborative gathering designed to bring teams, leaders, and stakeholders together to share insights, discuss business strategies, and strengthen cross-functional collaboration. The event features engaging sessions, knowledge sharing, networking opportunities, and discussions focused on innovation, growth, and achieving organizational goals.'
      );

      await page.getByRole('textbox', { name: 'Event Short Listing' }).fill(
        'BU Summit Event shortlisting is conducted to identify and select the most relevant participants, sessions, and opportunities that align with the event objectives. The process ensures effective collaboration, meaningful engagement, and maximum value for attendees through structured evaluation and selection criteria.'
      );

      await fillRichTextByLabel(page, 'Event Footer', '2026 BU Summit Events. All rights reserved. Designed to encourage collaboration, innovation, and business excellence.');
      await fillRichTextByLabel(page, 'Event Closed Display Text', 'BU Summit Events is closed');
    });

    await test.step('Configure guest registration', async () => {
      await page.getByRole('checkbox', { name: 'Display Guest Registration' }).check();
      await page.getByRole('spinbutton', { name: 'Guest Max Amount' }).fill('10');
      await page.getByRole('textbox', { name: 'Guest Registration Add Button' }).fill('Register a Guest');
      await page.getByRole('textbox', { name: 'No Guest Registrations Added' }).fill('No Guests Added');
      await page.getByRole('textbox', { name: 'Guest Registration Title' }).fill('BU Summit Events - Guest Registration');

      await fillRichTextByLabel(page, 'Guest Registration Description', 'Guest registration for participation in the event and related activity');

      await page.getByRole('textbox', { name: 'Event Guest Submit List Label' }).fill('Guest List');
    });

    await test.step('Fill confirmation, cancel-review and submit titles', async () => {
      await page.getByRole('textbox', { name: 'Event Confirmation Title' }).fill('Bu Event Confirmation');
      await page.getByRole('textbox', { name: 'Event Cancel Review Title' }).fill('Cancellation');
      await page.getByRole('textbox', { name: 'Event Submit Title' }).fill('Submit');
    });

    await test.step('Configure contact matching', async () => {
      await page.getByRole('combobox', { name: 'Contact Matching Rules' }).click();
      await page.getByText('Use Salesforce Duplicate Rule (Person Account)').click();
      await page.getByRole('combobox', { name: 'Contact Creation Duplicate' }).click();
      await page.locator('span').filter({ hasText: 'Person Account Creation' }).first().click();
    });

    await test.step('Configure event fee and payment gateway', async () => {
      await page.getByRole('spinbutton', { name: 'Event Fee', exact: true }).fill('100');
      await page.getByRole('spinbutton', { name: 'Event Fee Additional' }).fill('30');
      await page.getByRole('combobox', { name: 'Payment Gateway' }).click();
      // The picklist's UI label is "Stripe Payment" even though its underlying
      // active API value in this org is "SummitEventsStripePayment" — labels
      // and API names differ, so clicking by this visible text is correct here.
      await page.getByText('Stripe Payment').click();
    });

    await test.step('Configure donation settings', async () => {
      await page.getByRole('checkbox', { name: 'Display Optional Donation' }).check();
      await page.getByRole('textbox', { name: 'Donation Suggested Amount List' }).fill('10\n20\n30');

      await page.getByRole('combobox', { name: 'Donation Allocation 1' }).click();
      await page.getByRole('combobox', { name: 'Donation Allocation 1' }).fill('child');
      await page.getByTitle('Child Support').click();

      await page.getByRole('combobox', { name: 'Donation Allocation 2' }).click();
      await page.getByRole('combobox', { name: 'Donation Allocation 2' }).fill('sch');
      await page.getByTitle('Scholarship Fund').click();

      await page.getByRole('textbox', { name: 'Donation Title' }).fill('Donation for Community Support Initiatives');
    });

    await page.pause(); // stays open here for manual review — close the Inspector/browser to end the test

  });

});
