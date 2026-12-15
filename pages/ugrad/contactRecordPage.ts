import { Page, Locator, expect } from '@playwright/test';

// Reads a labelled field's rendered value off any Lightning record page
// (Contact, Inquiry, Contact Lifecycle, ...). Each field's value lives
// inside a Lightning web component's shadow DOM, which isn't reachable via
// outerHTML — but body.innerText() flattens shadow content correctly,
// laying each field out as consecutive lines: the label, an optional
// "Help <label>" line, the value, and (if editable) an "Edit <label>" line.
// Checkbox fields repeat the label again right after the True/False value
// (for the checkbox's own accessible name), which is what distinguishes
// them from a plain text value here. A lookup field whose label happens to
// equal its target object's name (e.g. a "Contact" field pointing to a
// Contact record) renders that object-icon's alt text as its own line
// between the label and the real value — skipped the same way. Exported
// standalone (not just a class method) so it can be used against any
// record page's body text, not only ContactRecordPage's own.
export function getFieldValue(pageText: string, label: string): string {
  const lines = pageText.split('\n').map(l => l.trim());
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== label) continue;
    let j = i + 1;
    if (lines[j] === `Help ${label}`) j++;
    if (lines[j] === label) j++; // lookup's record-type icon alt text repeating the label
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

  // Switches to a record page's own tab (e.g. "Details", "Related") —
  // some tabs (like Activity) are selected by default and have to be
  // switched away from before reading field values off "Details".
  async clickTab(tabName: string): Promise<void> {
    await this.page.getByRole('tab', { name: tabName }).click();
    await this.page.waitForTimeout(1500);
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
    // .first() — some quick link names (e.g. "Relationships") render as
    // multiple separate links in this panel for the same underlying object.
    const link = this.relatedListQuickLinksPanel.getByRole('link', { name: new RegExp(`^${linkName}`) }).first();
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

  // Same navigation as openQuickLink, but stops with the individual record
  // open instead of auto-returning to the Contact — for quick links whose
  // record needs field-level assertions before coming back. Returns the
  // opened record's own heading text (its Name, e.g. "CL-8182596"), which
  // doubles as a cheap identity check for mirror-record comparisons. Call
  // returnToContactFromRelatedList(fullName, 2) afterward.
  async openQuickLinkRecord(
    linkName: string,
    urlPattern: RegExp,
    recordPattern: RegExp
  ): Promise<string> {
    // .first() — some quick link names (e.g. "Relationships") render as
    // multiple separate links in this panel for the same underlying object.
    const link = this.relatedListQuickLinksPanel.getByRole('link', { name: new RegExp(`^${linkName}`) }).first();
    const alreadyShown = await link.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
    if (!alreadyShown) {
      await this.relatedListQuickLinksPanel.getByRole('link', { name: /Show All/ }).click();
      await this.page.waitForTimeout(1000);
    }
    await link.scrollIntoViewIfNeeded();
    await link.click();
    await this.page.waitForURL(urlPattern, { timeout: 30_000 });
    await this.page.waitForTimeout(3000);

    await this.page.getByRole('link', { name: recordPattern }).first().click();
    await this.page.waitForURL(/\/lightning\/r\/.+\/view/, { timeout: 30_000 });
    await this.page.waitForTimeout(2000);
    const heading = this.page.getByRole('heading', { level: 1 }).first();
    await expect(heading, `${linkName} record should open`).toBeVisible();
    return (await heading.textContent())?.trim() ?? '';
  }

  // Enrollment History's one row identifies itself by the plain school name
  // (no numbered code) in its "Enrollment History Name" column — the same
  // text also appears in that row's separate "School" lookup column, but the
  // Name column's link renders first in DOM order, so .first() targets the
  // actual record rather than the School lookup. Leaves the browser on the
  // opened record; call returnToContactFromRelatedList(fullName, 2)
  // afterward to get back to the Contact.
  async openEnrollmentHistoryRecord(schoolDisplayName: string): Promise<void> {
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

    await this.page.getByRole('link', { name: schoolDisplayName, exact: true }).first().click();
    await this.page.waitForURL(/\/lightning\/r\/.+\/view/, { timeout: 30_000 });
    await this.page.waitForTimeout(2000);
    await expect(this.page.getByRole('heading', { level: 1 }).first(), 'Enrollment History record should open').toBeVisible();
  }

  // Reads a Related List Quick Link's record count off its "<Name> (N)"
  // label (only rendered once "Show All" has been expanded) — used for
  // quick links where confirming a record exists is enough (e.g. a
  // Parent/Guardian's "Relationships" link going from 0 to 1 confirms it
  // linked to the Student), without needing to open the record itself.
  async getQuickLinkCount(linkName: string): Promise<number> {
    const showAll = this.relatedListQuickLinksPanel.getByRole('link', { name: /^Show All/ });
    const isShowAllVisible = await showAll.isVisible().catch(() => false);
    if (isShowAllVisible) {
      await showAll.click();
      await this.page.waitForTimeout(1000);
    }

    const link = this.relatedListQuickLinksPanel.getByRole('link', { name: new RegExp(`^${linkName} \\(\\d+\\)`) }).first();
    const text = await link.textContent();
    const match = text?.match(/\((\d+)\)/);
    return match ? Number(match[1]) : 0;
  }

  // levels: how many goBack() calls to reach the Contact record (1 for a
  // related-list page, 2 for an individually opened record under it).
  async returnToContactFromRelatedList(fullName: string, levels: number = 1): Promise<void> {
    for (let i = 0; i < levels; i++) {
      await this.page.goBack();
    }
    await this.waitForLoaded(fullName);
  }
}
