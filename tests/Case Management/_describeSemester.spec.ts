import { test } from '@playwright/test';
import { loginSF } from '../../utils/auth';
import { navigateToNewCaseForm } from '../../utils/CaseManagementHelpers/caseCreationHelper';

async function dumpOptions(page: any, label: string) {
  const combobox = page.getByRole('combobox', { name: label, exact: true });
  await combobox.click();
  const listboxId = await combobox.getAttribute('aria-controls');
  const options = await page.locator(`#${listboxId} lightning-base-combobox-item`).evaluateAll((els: Element[]) =>
    els.map(e => e.getAttribute('data-value'))
  );
  console.log(`${label} OPTIONS:`, JSON.stringify(options));
  await page.keyboard.press('Escape');
}

test('explore semester/year fields and contact lookup', async ({ page }) => {
  test.setTimeout(120000);

  await loginSF(page);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(5000);

  await navigateToNewCaseForm(page);

  await dumpOptions(page, 'Effective Semester');
  await dumpOptions(page, 'Effective Year');
  await dumpOptions(page, 'Return Semester');
  await dumpOptions(page, 'Return Year');

  // Contact lookup interaction
  const contactInput = page.getByPlaceholder('Search Contacts...');
  await contactInput.click();
  await contactInput.fill('Test Test0502');
  await page.waitForTimeout(2000);
  const contactOptions = await page.locator("lightning-base-combobox-item").evaluateAll((els: Element[]) =>
    els.map(e => e.textContent?.trim())
  );
  console.log('CONTACT LOOKUP RESULTS:', JSON.stringify(contactOptions));
});
