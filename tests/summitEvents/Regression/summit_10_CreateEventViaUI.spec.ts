import { test, expect, Page } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';

// Recorded via Playwright codegen against a live Summit Event "New" form in
// Lightning, then cleaned up (codegen captures every keystroke — e.g. typing
// "Test" one letter at a time — this keeps only each field's final value).
// NOTE: the recording stops right after "Donation Title" — it never clicks
// Save, so as written this fills the form but does not persist the record.

// codegen located these rich-text (Quill) fields by DOM position
// (flexipage-field:nth-child(N)), which broke live — the field order it
// captured didn't match this org's actual render order. Locating by the
// field's own accessible name instead is robust regardless of position on
// the page. NOTE: each of these fields renders as a `group` whose accessible
// name IS the field label (confirmed live) — not a `<label>` element, which
// is what codegen's original xpath (`//label[normalize-space()='...']`)
// assumed; that xpath never matches anything here, so getByRole is used
// instead.
async function fillRichTextByLabel(page: Page, labelText: string, value: string) {
  const editor = page.getByRole('group', { name: labelText, exact: true });
  await editor.locator('.slds-rich-text-area__content').click();
  await editor.locator('.ql-clipboard').fill(value);
}

// Shared by every "Ask ..." field (Phone Options / Standard Options) and the
// "Add Info Question Type N" fields — all render their dropdown items as
// <lightning-base-combobox-item data-value="...">, and confirmed live: the
// visible label lives in the component's shadow DOM, so it isn't exposed via
// the accessibility tree — getByRole('option', { name }) can't match these
// (their computed accessible name is empty). data-value is the only reliable
// selector, same convention summitEventPage.ts already uses for this
// component (see cancelledStatusValue). Each field has its own option set
// (e.g. "Ask Phone"'s is entirely different from the other "Ask ..." fields'
// "Do not ask"/"Ask"/"Ask and require"), so `value` is plain text rather than
// a shared union type.
async function selectComboboxOption(page: Page, comboboxName: string, value: string) {
  const combobox = page.getByRole('combobox', { name: comboboxName, exact: true });
  await combobox.scrollIntoViewIfNeeded();
  // Each previously-opened dropdown panel stays in the DOM (hidden, not
  // removed) after a selection — so by the 2nd+ field sharing a value's text
  // (e.g. every "Ask ..." field has a "Do not ask"), a data-value match
  // resolves to one stale leftover item plus the currently-open one. The
  // newest panel is always rendered last, so .last() reliably picks it.
  const item = page.locator(`lightning-base-combobox-item[data-value="${value}"]`).last();

  // Confirmed live: after several prior "Ask .../Add Info ..." dropdowns have
  // already been opened and closed on this same form, a freshly-opened panel
  // occasionally fails to render in time (an isolated repro of the identical
  // steps did not reproduce it — looks like an intermittent Lightning
  // rendering hiccup under a long-running session, not a one-off bad
  // locator). Retrying the open rather than failing outright — guarded by
  // aria-expanded so a retry doesn't just re-click (and re-close) a combobox
  // that's already open from the previous attempt. NOTE: pressing Escape here
  // to force-close between attempts was tried first and made things worse —
  // confirmed live it also reaches the surrounding "New Summit Events" modal
  // (Escape is its own close shortcut), destabilizing the whole form instead
  // of just the dropdown.
  await expect(async () => {
    if ((await combobox.getAttribute('aria-expanded')) !== 'true') {
      await combobox.click();
    }
    await item.waitFor({ state: 'visible', timeout: 2000 });
  }).toPass({ timeout: 15000, intervals: [500] });

  await item.click();
}

test.describe('Summit Event Setup', () => {

  test('Create a new Summit Event via the Lightning UI', async ({ page }) => {
    test.setTimeout(0); // no timeout — stays open at the end for manual review

    const summitSF = new summitEventSF(page, {});

    // Navigates via the App Launcher (same path every other summit spec uses)
    // rather than a direct page.goto to the Account list + clicking a
    // "Summit Events" nav link — that link only exists in the nav bar of
    // whichever Lightning app happens to be currently open for this user, and
    // Salesforce persists that per-user across fresh logins (e.g. a leftover
    // Service Console session from Case Management runs, with its own Case
    // tabs still open and no "Summit Events" link in its nav), so the direct
    // link click times out whenever that app isn't already the active one.
    await test.step('Login to SalesForce and open the Summit Events list', async () => {
      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(5000);
      await summitSF.appLauncher.click();
      await summitSF.appSearch.fill('Summit');
      await summitSF.summitEvents.first().click();
      await summitSF.summitEventsTab.waitFor({ state: 'visible', timeout: 30000 });
      await summitSF.summitEventsTab.click();
      await page.waitForTimeout(3000);
      await summitSF.recentView.waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(1000);
      await summitSF.recentView.click();
      await page.waitForLoadState('domcontentloaded');
      await summitSF.all.click();
      await summitSF.summitEventsAllHeading.waitFor({ state: 'visible', timeout: 10000 });
      await page.getByRole('button', { name: 'New' }).click();
    });

    await test.step('Fill basic event details', async () => {
      await page.getByRole('textbox', { name: 'Event Label' }).fill('TestEventTestEvent');
      await page.getByRole('textbox', { name: 'Event Name' }).fill('TestEvent');
      await page.getByRole('combobox', { name: 'Event Status' }).click();
      await page.getByRole('option', { name: 'Active', exact: true }).click();
      // Each day cell in this org's Lightning date picker is a `gridcell`,
      // not a `button` — codegen recorded the latter, which never matches.
      await page.getByRole('textbox', { name: 'Start Date', exact: true }).click();
      await page.getByRole('gridcell', { name: '25', exact: true }).click();
      await page.getByRole('textbox', { name: 'End Date', exact: true }).click();
      await page.getByRole('button', { name: 'Next Month' }).click();
      await page.getByRole('gridcell', { name: '25', exact: true }).click();
      // Codegen recorded this field's label as "Group" — it's actually
      // "Audience" in the live layout.
      await page.getByLabel('Audience').getByRole('option', { name: 'Alumni' }).click();
      await page.getByLabel('Audience').getByRole('button', { name: 'Move selection to Chosen' }).click();

      // Event Sponsor is the same dual-listbox widget as Audience — move each
      // selection over one at a time (the "Available" list re-renders after
      // each move, so each option is queried fresh rather than batched).
      await page.getByLabel('Event Sponsor').getByRole('option', { name: "President's Cabinet", exact: true }).click();
      await page.getByLabel('Event Sponsor').getByRole('button', { name: 'Move selection to Chosen' }).click();
      await page.getByLabel('Event Sponsor').getByRole('option', { name: 'Human Resources', exact: true }).click();
      await page.getByLabel('Event Sponsor').getByRole('button', { name: 'Move selection to Chosen' }).click();
    });

    await test.step('Fill location details', async () => {
      await page.getByRole('textbox', { name: 'Location Title' }).fill('Boston University');
      await page.getByRole('textbox', { name: 'Location Address' }).fill('Boston University');
    });

    await test.step('Fill description, short listing, footer and closed-registration text', async () => {
      // Rich-text (Quill) editors are filled via their hidden .ql-clipboard
      // input — the same trick codegen uses to simulate a paste, since a
      // plain .fill() on the visible editable area doesn't work reliably.
      // Targeted by label (see fillRichTextByLabel) rather than `.first()` —
      // a positional selector here silently filled the wrong field (or none)
      // once "Event Description" wasn't reliably the first such element.
      await fillRichTextByLabel(page, 'Event Description',
        'The BU Summit Event is a collaborative gathering designed to bring teams, leaders, and stakeholders together to share insights, discuss business strategies, and strengthen cross-functional collaboration. The event features engaging sessions, knowledge sharing, networking opportunities, and discussions focused on innovation, growth, and achieving organizational goals.'
      );

      await page.getByRole('textbox', { name: 'Event Short Listing' }).fill(
        'BU Summit Event shortlisting is conducted to identify and select the most relevant participants, sessions, and opportunities that align with the event objectives. The process ensures effective collaboration, meaningful engagement, and maximum value for attendees through structured evaluation and selection criteria.'
      );

      await fillRichTextByLabel(page, 'Event Footer', '2026 BU Summit Events. All rights reserved. Designed to encourage collaboration, innovation, and business excellence.');
      await fillRichTextByLabel(page, 'Event Closed Display Text', 'BU Summit Events is closed');
    });

    await test.step('Configure standard registrant question options', async () => {
      // Every field not listed here stays at its "Do not ask" default.
      await selectComboboxOption(page, 'Ask Phone', 'Ask mobile');
      await selectComboboxOption(page, 'Ask Preferred First Name', 'Ask and require');
      await selectComboboxOption(page, 'Ask Gender', 'Ask');
      await selectComboboxOption(page, 'Ask Title', 'Ask');
      await selectComboboxOption(page, 'Ask Company/Organization', 'Ask');
      await selectComboboxOption(page, 'Ask Date Of Birth', 'Ask');
      await selectComboboxOption(page, 'Ask Dietary Restrictions', 'Ask');
    });

    await test.step('Configure additional info questions', async () => {
      // "Add Info Question Type N" options: Pick-list[/required], Text area
      // [/required], Text box[/required] — the "required" variant is a
      // distinct picklist value, not a separate checkbox. "Pick List N" (255
      // char max) holds the picklist's values, one per line, same convention
      // as "Donation Suggested Amount List" above — "Pick List Long N"
      // (10000 char max) exists for overflow and isn't needed here.
      await selectComboboxOption(page, 'Add Info Question Type 1', 'Pick-list');
      await page.getByRole('textbox', { name: 'Add Info Question Text 1', exact: true }).fill('What size T-shirt would you like?');
      await page.getByRole('textbox', { name: 'Add Info Question Pick List 1', exact: true }).fill('Small\nMedium\nLarge\nX-Large');

      await selectComboboxOption(page, 'Add Info Question Type 2', 'Text area');
      await page.getByRole('textbox', { name: 'Add Info Question Text 2', exact: true }).fill('Do you have any dietary or accessibility needs we should know about?');

      await selectComboboxOption(page, 'Add Info Question Type 3', 'Text box');
      await page.getByRole('textbox', { name: 'Add Info Question Text 3', exact: true }).fill('What organization or department are you representing?');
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
      await page.getByTitle('Child Support', { exact: true }).click();

      await page.getByRole('combobox', { name: 'Donation Allocation 2' }).click();
      await page.getByRole('combobox', { name: 'Donation Allocation 2' }).fill('sch');
      // Non-exact getByTitle substring-matches several other funds whose
      // title contains "Scholarship Fund" (e.g. "... Scholarship Fund at
      // Questrom") — exact is required to land on the right option.
      await page.getByTitle('Scholarship Fund', { exact: true }).click();

      await page.getByRole('textbox', { name: 'Donation Title' }).fill('Donation for Community Support Initiatives');
    });

    await page.pause(); // stays open here for manual review — close the Inspector/browser to end the test

  });

});
