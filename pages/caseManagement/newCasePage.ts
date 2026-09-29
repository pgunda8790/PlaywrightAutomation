import { Page, Locator } from '@playwright/test';

export class NewCasePage {
  appLauncher: Locator;
  appSearch: Locator;
  casesNavItem: Locator;
  newButton: Locator;
  additionalInfoSection: Locator;
  saveButton: Locator;
  toast: Locator;

  constructor(private page: Page) {
    this.appLauncher = page.locator("//button[@title='App Launcher']");
    this.appSearch = page.locator("//input[contains(@placeholder,'Search apps and items')]");
    this.casesNavItem = page.locator("//a[@data-label='Cases']");
    this.newButton = page.locator("a[title='New'], button[title='New']").first();
    this.additionalInfoSection = page.getByText('Additional Information', { exact: true });
    this.saveButton = page.getByRole('button', { name: 'Save', exact: true });
    this.toast = page.locator('.slds-notify, .forceToastMessage');
  }

  // Type/Case Reason/Reason for Request all render as standard Lightning
  // comboboxes, and a couple of values (e.g. "Missing Materials") appear on
  // more than one of those fields' option lists. A bare
  // `lightning-base-combobox-item[data-value=...]` selector would therefore
  // match more than one element (strict-mode violation) since a closed
  // combobox's listbox stays in the DOM. Scoping the click to the trigger's
  // own aria-controls listbox avoids that collision.
  async selectPicklist(label: string, value: string) {
    const combobox = this.page.getByRole('combobox', { name: label, exact: true });
    await combobox.click();
    const listboxId = await combobox.getAttribute('aria-controls');
    await this.page.locator(`#${listboxId} lightning-base-combobox-item[data-value="${value}"]`).click();
  }
}
