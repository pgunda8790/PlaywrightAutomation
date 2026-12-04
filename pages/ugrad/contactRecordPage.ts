import { Page, Locator, expect } from '@playwright/test';

// Reads a labelled field's rendered value off any Lightning record page
// (Contact, Inquiry, Contact Lifecycle, ...). Each field's value lives
// inside a Lightning web component's shadow DOM, which isn't reachable via
// outerHTML — but body.innerText() flattens shadow content correctly,
// laying each field out as consecutive lines: the label, an optional
// "Help <label>" line, the value, and (if editable) an "Edit <label>" line.
// Checkbox fields repeat the label again right after the True/False value
// (for the checkbox's own accessible name), which is what distinguishes
// them from a plain text value here. Exported standalone (not just a class
// method) so it can be used against any record page's body text, not only
// ContactRecordPage's own.
export function getFieldValue(pageText: string, label: string): string {
  const lines = pageText.split('\n').map(l => l.trim());
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== label) continue;
    let j = i + 1;
    if (lines[j] === `Help ${label}`) j++;
    const value = lines[j];
    if (value === `Edit ${label}`) continue; // a checkbox's own repeated label, not the field row
    if (value === '') continue; // the compact highlights-panel summary card has no value here — keep looking
    if ((value === 'True' || value === 'False') && lines[j + 1] === label) return value;
    return value;
  }
  throw new Error(`Field "${label}" not found on the record page`);
}

// The Contacts list view (reached via "View Contacts") and a Contact's own
// record page, including its "Related List Quick Links" panel.
export class ContactRecordPage {
  searchThisListBox: Locator;
  relatedListQuickLinksPanel: Locator;

  constructor(private page: Page) {
    // Exposes its accessible name via aria-label, not the placeholder
    // attribute.
    this.searchThisListBox = page.locator("//input[@aria-label='Search this list...']");
    this.relatedListQuickLinksPanel = page.locator('article').filter({ has: page.getByText('Related List Quick Links') });
  }

  // From the Contacts list view, searches for the given Contact by full name
  // and opens its record. The list-view search box re-renders the grid
  // asynchronously, so the Name-column link is waited on explicitly rather
  // than clicked immediately after Enter.
  async searchAndOpen(fullName: string): Promise<void> {
    // .fill() sets the value directly without real keystroke events, which
    // this list view's search input doesn't pick up — click to focus it and
    // type character-by-character instead so its own key handlers fire.
    await this.searchThisListBox.click();
    await this.searchThisListBox.pressSequentially(fullName);
    await this.searchThisListBox.press('Enter');

    const contactLink = this.page.getByRole('link', { name: fullName });
    await contactLink.waitFor({ state: 'visible' });
    await contactLink.click();

    await this.page.waitForURL(/\/lightning\/r\/Contact\/\w+\/view/);
  }

  // waitForURL only confirms the URL changed, not that the record page has
  // finished rendering — wait for the Contact's own name heading first.
  async waitForLoaded(fullName: string): Promise<void> {
    await this.page.getByRole('heading', { name: fullName, level: 1 }).waitFor({ timeout: 30_000 });
    await this.page.waitForTimeout(3000);
  }

  async getBodyText(): Promise<string> {
    return this.page.locator('body').innerText();
  }

  async getFieldValue(label: string): Promise<string> {
    return getFieldValue(await this.getBodyText(), label);
  }

  // Follows one "Related List Quick Links" entry from this Contact record
  // through to its related-list page, confirms the URL reflects the
  // expected child-relationship API name, then (when the list has
  // individually openable records, identified by recordPattern) opens the
  // first one and confirms it loads. Returns to the Contact record
  // afterward either way. Browser back-navigation can restore the
  // quick-links panel already expanded (bfcache keeps whatever state it was
  // in before), so "Show All" is only clicked when the target link isn't
  // already showing.
  async openQuickLink(
    fullName: string,
    linkName: string,
    urlPattern: RegExp,
    recordPattern?: RegExp
  ): Promise<void> {
    const link = this.relatedListQuickLinksPanel.getByRole('link', { name: new RegExp(`^${linkName}`) });
    const alreadyShown = await link.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
    if (!alreadyShown) {
      await this.relatedListQuickLinksPanel.getByRole('link', { name: /Show All/ }).click();
      await this.page.waitForTimeout(1000);
    }
    await link.scrollIntoViewIfNeeded();
    await link.click();
    await this.page.waitForURL(urlPattern, { timeout: 30_000 });
    await this.page.waitForTimeout(3000);

    if (recordPattern) {
      await this.page.getByRole('link', { name: recordPattern }).first().click();
      await this.page.waitForURL(/\/lightning\/r\/.+\/view/, { timeout: 30_000 });
      await this.page.waitForTimeout(2000);
      await expect(this.page.getByRole('heading', { level: 1 }).first(), `${linkName} record should open`).toBeVisible();
      await this.page.goBack(); // record -> related list
    }

    await this.page.goBack(); // related list -> Contact record
    await this.waitForLoaded(fullName);
  }

  // Enrollment History's one row identifies itself by the plain school name
  // (no numbered code), which also repeats elsewhere in the same row — not
  // safe to click unambiguously, so this only navigates to the related list
  // and returns its body text for the caller to assert on, without trying
  // to open an individual record.
  async openEnrollmentHistoryList(): Promise<string> {
    const link = this.relatedListQuickLinksPanel.getByRole('link', { name: /^Enrollment History/ });
    const alreadyShown = await link.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
    if (!alreadyShown) {
      await this.relatedListQuickLinksPanel.getByRole('link', { name: /Show All/ }).click();
      await this.page.waitForTimeout(1000);
    }
    await link.scrollIntoViewIfNeeded();
    await link.click();
    await this.page.waitForURL(/TargetX_SRMb__Enrollment_History__r/, { timeout: 30_000 });
    await this.page.waitForTimeout(3000);
    return this.getBodyText();
  }

  async returnToContactFromRelatedList(fullName: string): Promise<void> {
    await this.page.goBack();
    await this.waitForLoaded(fullName);
  }
}
