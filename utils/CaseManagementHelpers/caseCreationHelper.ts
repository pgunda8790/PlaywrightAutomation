import { Page, expect, test } from '@playwright/test';
import { NewCasePage } from '../../pages/caseManagement/newCasePage';
import { createFlowState } from '../flowStateManager';

export interface CaseCombination {
  type: string;
  caseReason: string;
  reasonForRequest: string;
}

export interface CreatedCaseRecord extends CaseCombination {
  caseNumber: string;
  url: string;
}

// Case Origin is required on the New Case form but isn't one of the three
// fields we're cycling combinations over, so every case gets this fixed value.
const DEFAULT_ORIGIN = 'Phone';

const casesFlow = createFlowState('caseManagementFlowState.json');

export async function navigateToNewCaseForm(page: Page): Promise<NewCasePage> {
  const casePage = new NewCasePage(page);

  await test.step('Open Cases via App Launcher', async () => {
    await expect(async () => {
      await casePage.appLauncher.click();
      await expect(casePage.appSearch).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 15000 });

    await casePage.appSearch.fill('Case');
    await page.waitForTimeout(2000);
    await casePage.casesNavItem.first().click();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(4000);
  });

  await test.step('Open the New Case form', async () => {
    await casePage.newButton.click();
    await page.waitForTimeout(3000);
    await casePage.additionalInfoSection.click();
    await page.waitForTimeout(1000);
  });

  return casePage;
}

export async function createCase(page: Page, combo: CaseCombination): Promise<{ caseNumber: string; url: string }> {
  const casePage = new NewCasePage(page);

  await test.step(`Fill Type="${combo.type}", Case Reason="${combo.caseReason}", Reason for Request="${combo.reasonForRequest}"`, async () => {
    await casePage.selectPicklist('Case Origin', DEFAULT_ORIGIN);
    await casePage.selectPicklist('Type', combo.type);
    await casePage.selectPicklist('Case Reason', combo.caseReason);
    await casePage.selectPicklist('Reason for Request', combo.reasonForRequest);
  });

  let caseNumber = '';

  await test.step('Save the case and read back the Case Number', async () => {
    await casePage.saveButton.click();
    await expect(casePage.toast).toBeVisible({ timeout: 15000 });

    const toastText = (await casePage.toast.allTextContents()).join(' ');
    const match = toastText.match(/Case "(\d+)" was created/);
    if (!match) {
      throw new Error(`Could not read a Case Number from the save confirmation. Toast said: "${toastText}"`);
    }
    caseNumber = match[1];
  });

  return { caseNumber, url: page.url() };
}

export async function verifyCaseAppearsInList(page: Page, caseNumber: string) {
  await test.step(`Verify Case ${caseNumber} is visible under Cases`, async () => {
    await page.goto(`${process.env.orgURL}/lightning/o/Case/home`);
    await page.waitForLoadState('domcontentloaded');
    await page.getByPlaceholder('Search this list...').fill(caseNumber);
    await expect(page.getByRole('link', { name: caseNumber, exact: true })).toBeVisible({ timeout: 15000 });
  });
}

// Persists every case this suite creates (Case Number, Id-bearing URL, and the
// field combination used) so the whole batch can be found and bulk-deleted
// later without having to re-derive which records were test data.
export function trackCreatedCase(record: CreatedCaseRecord) {
  const existing: CreatedCaseRecord[] = casesFlow.getValue('createdCases') || [];
  existing.push(record);
  casesFlow.setValue('createdCases', existing);
}
