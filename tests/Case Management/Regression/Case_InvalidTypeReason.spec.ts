import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import {
  navigateToNewCaseForm,
  CaseCombination,
} from '../../../utils/CaseManagementHelpers/caseCreationHelper';

// Case Reason is a Record-Type-controlled picklist - selecting a Record Type
// already narrows the Case Reason dropdown down to just the values valid for
// *some* Type under that Record Type. Within that narrowed set, Salesforce
// separately enforces exactly which Case Reason goes with which Type via a
// per-record-type validation rule (Enforce_Type_Reason_Map_FinAid / _StuSvc
// / _Adm - see data/caseManagement_test_data.xlsx, "Notes" sheet, for the
// full per-Type map used by the positive scenarios in each record type's own
// caseCreation_*.spec.ts). So a Case Reason that's valid for the Record Type
// generally, but wrong for the specific Type chosen, is still fillable on
// the form and gets caught by Salesforce only at Save - exactly the gap each
// of these three combinations (one per record type) targets.
const INVALID_COMBINATIONS: CaseCombination[] = [
  {
    recordType: 'Financial Aid',
    type: 'Financial Aid Inquiry',
    // "Other" is valid for Scholarships/Student Employment, but not for
    // Financial Aid Inquiry (allowed: Inquiry, Eligibility Question, Missing
    // Materials, Status Update, Appeal, Request for Information).
    caseReason: 'Other',
    origin: 'Web',
    accountName: 'Test Test0502',
    expectedOwner: 'Financial Assistance',
  },
  {
    recordType: 'Student Services',
    type: 'Withdrawal',
    // "Medical" is valid for Leave of Absence (LoA)/Extension of Leave of
    // Absence/Return from Leave of Absence, but not for Withdrawal (allowed:
    // Personal, Administrative, Inquiry).
    caseReason: 'Medical',
    origin: 'Web',
    accountName: 'Test Test0502',
    expectedOwner: 'Student Services',
  },
  {
    recordType: 'Admissions',
    type: 'Admission Decision',
    // "Missing Materials" is valid for Application Status/International
    // Admissions/QuestBridge, but not for Admission Decision (allowed:
    // Appeal, Inquiry, Technical Issue, Status Update, Guaranteed Transfer).
    caseReason: 'Missing Materials',
    origin: 'Web',
    accountName: 'Test Test0502',
    expectedOwner: 'Admissions',
  },
];

test.describe('Case Management - New Case Creation - invalid Type/Case Reason combination', () => {
  for (const [index, combo] of INVALID_COMBINATIONS.entries()) {
    test(`[Invalid Case ${index + 1}/${INVALID_COMBINATIONS.length}] Record Type="${combo.recordType}" | Type="${combo.type}" | Case Reason="${combo.caseReason}" is blocked by the Type/Reason validation rule`, async ({ page }) => {
      test.setTimeout(120000);

      await test.step('Login to Salesforce', async () => {
        await loginSF(page);
        await page.waitForLoadState('domcontentloaded');
        await page.waitForTimeout(5000);
      });

      // Opens the Service Console, starts a New Case, and picks the Record
      // Type - identical setup to the positive suite.
      const casePage = await navigateToNewCaseForm(page, combo);

      await test.step(`Fill Type="${combo.type}", Case Reason="${combo.caseReason}" (invalid pair)`, async () => {
        const subject = `Automation: Invalid Combo - ${combo.type} | ${combo.caseReason}`;
        await casePage.subjectInput.fill(subject);
        await casePage.selectLookup('Account Name', combo.accountName, combo.accountName);
        await casePage.selectPicklist('Case Origin', combo.origin);
        await casePage.selectPicklist('Type', combo.type);
        await casePage.selectPicklist('Case Reason', combo.caseReason);
        console.log(`Filled Subject="${subject}", Type="${combo.type}", Case Reason="${combo.caseReason}".`);
      });

      await test.step('Save and verify Salesforce rejects it with a validation-rule error', async () => {
        await casePage.saveButton.click();

        // A failed Save opens the "We hit a snag." dialog listing each
        // error, rather than redirecting to a saved record.
        await expect(casePage.validationError).toBeVisible({ timeout: 15000 });
        const errorText = (await casePage.validationError.innerText()).trim();
        console.log(`Validation error shown on Save: "${errorText}"`);
        expect(errorText, 'Validation error dialog was visible but had no text').toBeTruthy();

        // The record must not have actually saved - still on the New Case
        // form (Save button still present) rather than redirected to a
        // created Case record, and no success toast appeared.
        await expect(casePage.saveButton).toBeVisible();
        await expect(page).not.toHaveURL(/\/lightning\/r\/Case\//);
        await expect(casePage.toast).toHaveCount(0);
      });
    });
  }
});
