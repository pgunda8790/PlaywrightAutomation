import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import {
  navigateToNewCaseForm,
  createCase,
  trackCreatedCase,
  CaseCombination,
} from '../../../utils/CaseManagementHelpers/caseCreationHelper';
import { NewCasePage } from '../../../pages/caseManagement/newCasePage';
import { getSFAccessToken } from '../../../utils/sfJwtAuth';
import { runSOQL } from '../../../utils/apiHelper';

// Any valid, already-covered combination works here - this spec isn't
// re-testing the New Case form, just the org's "Sub-Status is required when
// Status is set to On Hold." validation rule.
const combo: CaseCombination = {
  recordType: 'Financial Aid',
  // Deliberately not "Financial Aid Inquiry" - that Type's Case Reason
  // dependent picklist is currently intermittently failing to render any
  // options at all on this org (confirmed live, 2026-10-22: reproduced here
  // and by re-running the untouched caseCreation_FinancialAid.spec.ts suite against
  // that same Type), unrelated to anything built here. Scholarships +
  // Status Update is a separately-valid pair per
  // Enforce_Type_Reason_Map_FinAid (see newCaseCreation_InvalidTypeReason.spec.ts).
  type: 'Scholarships',
  caseReason: 'Status Update',
  origin: 'Web',
  accountName: 'Test Test0502',
  expectedOwner: 'Financial Assistance',
};

test.describe('Case Management - Status path negative validation', () => {
  test('Moving Status to On Hold without a Sub-Status is blocked by the validation rule', async ({ page }) => {
    test.setTimeout(180000);

    await test.step('Login to Salesforce', async () => {
      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(5000);
    });

    await navigateToNewCaseForm(page, combo);
    const result = await createCase(page, combo);
    expect(result.caseNumber, 'Case was saved but no Case Number could be read back from the confirmation toast').toBeTruthy();
    trackCreatedCase({ caseNumber: result.caseNumber, url: result.url, ...combo });

    const casePage = new NewCasePage(page);

    // Move New -> In Progress first, a prerequisite hop and not itself under
    // test. That transition hasn't needed a Sub-Status in practice on this
    // org (confirmed live, 2026-10-22), but defensively fill it if the Edit
    // Dependencies dialog does appear, same as the positive-path helper
    // (advanceCaseThroughStatusPath) already does.
    await test.step('Move Status to "In Progress"', async () => {
      await casePage.pathActionButton.click();
      const dialog = page.getByRole('dialog', { name: 'Edit Dependencies' });
      const dialogAppeared = await dialog
        .waitFor({ state: 'visible', timeout: 5000 })
        .then(() => true)
        .catch(() => false);

      if (dialogAppeared) {
        const subStatusCombo = dialog.getByRole('combobox', { name: 'Sub-Status', exact: true });
        await subStatusCombo.click();
        await page.waitForTimeout(1500);
        await dialog.getByText('Pending Approval', { exact: true }).click();
        await dialog.getByRole('button', { name: /^(Save|Done)$/ }).click();
      }
      await expect(casePage.caseDetailsStatusValue).toContainText('In Progress', { timeout: 15000 });
      console.log('Case status moved to "In Progress".');
    });

    // The actual negative scenario: try to move to "On Hold" without setting
    // the required Sub-Status.
    await test.step('Attempt to move Status to "On Hold" without a Sub-Status', async () => {
      await casePage.pathActionButton.click();
      const dialog = page.getByRole('dialog', { name: 'Edit Dependencies' });
      await expect(dialog).toBeVisible({ timeout: 10000 });

      // Confirm without picking a Sub-Status - it's left at its default
      // "--None--".
      await dialog.getByRole('button', { name: /^(Save|Done)$/ }).click();

      // Salesforce rejects the save with the validation rule's own error,
      // surfaced as an error toast rather than keeping the dialog open - the
      // dialog closes either way (confirmed live).
      await expect(casePage.toast).toContainText('Sub-Status is required when Status is set to On Hold.', { timeout: 15000 });
      console.log('Validation error shown: "Sub-Status is required when Status is set to On Hold."');

      // The record must not have actually moved to On Hold.
      await expect(casePage.caseDetailsStatusValue).toContainText('In Progress', { timeout: 15000 });
      console.log('Case Status remained "In Progress" - the invalid transition was blocked.');
    });

    await test.step(`Verify Case ${result.caseNumber} Status in Salesforce via API`, async () => {
      const accessToken = await getSFAccessToken();
      const records = await runSOQL(`SELECT Status FROM Case WHERE CaseNumber = '${result.caseNumber}'`, accessToken);
      expect(records.length, `No Case found in Salesforce with Case Number ${result.caseNumber}`).toBe(1);
      expect(records[0].Status, 'Case Status').toBe('In Progress');
      console.log(`Case ${result.caseNumber} Status confirmed as "In Progress" in Salesforce via API.`);
    });
  });
});
