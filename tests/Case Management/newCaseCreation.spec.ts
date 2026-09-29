import { test, expect } from '@playwright/test';
import '../../utils/Screenshothooks';
import { loginSF } from '../../utils/auth';
import {
  navigateToNewCaseForm,
  createCase,
  verifyCaseAppearsInList,
  trackCreatedCase,
  CaseCombination,
} from '../../utils/CaseManagementHelpers/caseCreationHelper';

// The org enforces a "Enforce_CaseType_Reason_Mapping" validation rule that
// only allows these Type -> Case Reason pairs. Any other pairing (including
// every value of Type="Missing Materials", which the rule maps to a Case
// Reason value — "Missing Documentation" — that isn't an active picklist
// value at all) is rejected by Salesforce at save time. The 5 Case Reason
// values absent from this list (Status Update, Eligibility Question,
// Technical Issue, Missing Materials, Visits & Events) are consequently
// unreachable through the UI under the current rule, so they're intentionally
// left out of the combinations below rather than generated to fail.
const VALID_TYPE_REASON_PAIRS: { type: string; caseReason: string }[] = [
  { type: 'Leave of Absence (LoA)', caseReason: 'Medical' },
  { type: 'Leave of Absence (LoA)', caseReason: 'Personal' },
  { type: 'Extension of Leave of Absence', caseReason: 'Medical' },
  { type: 'Extension of Leave of Absence', caseReason: 'Personal' },
  { type: 'Return from Leave of Absence', caseReason: 'Medical' },
  { type: 'Return from Leave of Absence', caseReason: 'Personal' },
  { type: 'Withdrawal', caseReason: 'Administrative' },
  { type: 'Required Intervention', caseReason: 'Administrative' },
  { type: 'General Inquiry', caseReason: 'Inquiry' },
];

const REASONS_FOR_REQUEST = [
  'Academic (general)',
  'Academic Difficulty',
  'Church Mission',
  'Family reasons',
  'Financial reasons',
  'Medical reasons',
  'Military Service',
  'Other',
  'Personal',
  'Quality of the experience',
  'Safety/security concerns',
  'Study Abroad not through BU',
  'Visa Issues',
  'Work/career/internship',
];

// One row per Reason for Request value (14, the longest list), cycling the 9
// valid Type/Case Reason pairs across those rows. That covers every Reason
// for Request value exactly once, and every valid Type (6) and Case Reason
// (4) value at least once, without generating combinations the validation
// rule above would reject.
const COMBINATIONS: CaseCombination[] = REASONS_FOR_REQUEST.map((reasonForRequest, i) => ({
  ...VALID_TYPE_REASON_PAIRS[i % VALID_TYPE_REASON_PAIRS.length],
  reasonForRequest,
}));

test.describe('Case Management - New Case Creation', () => {

  for (const [index, combo] of COMBINATIONS.entries()) {
    test(`[Case ${index + 1}/${COMBINATIONS.length}] Type="${combo.type}" | Case Reason="${combo.caseReason}" | Reason for Request="${combo.reasonForRequest}"`, async ({ page }) => {
      test.setTimeout(120000);

      await test.step('Login to Salesforce', async () => {
        await loginSF(page);
        await page.waitForLoadState('domcontentloaded');
        await page.waitForTimeout(5000);
      });

      await navigateToNewCaseForm(page);

      const { caseNumber, url } = await createCase(page, combo);
      expect(caseNumber, 'Case was saved but no Case Number could be read back from the confirmation toast').toBeTruthy();

      await verifyCaseAppearsInList(page, caseNumber);

      trackCreatedCase({ caseNumber, url, ...combo });
    });
  }

});
