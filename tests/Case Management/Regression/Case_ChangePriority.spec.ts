import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import {
  navigateToNewCaseForm,
  createCase,
  trackCreatedCase,
  CaseCombination,
} from '../../../utils/CaseManagementHelpers/caseCreationHelper';
import { changeCasePriority, verifyCaseOwnerAndPriorityInSalesforce } from '../../../utils/CaseManagementHelpers/caseEditHelper';

// A Case is created with whatever Priority the org defaults to (Medium,
// confirmed live) and then changed to each of these - every value on the
// picklist besides the default itself and "--None--" (a cleared state, not
// something a user would deliberately change *to*).
const PRIORITIES = ['Critical', 'Urgent', 'High', 'Low'];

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

test.describe('Case Management - Changing Case Priority', () => {
  // Each test creates its own Case and nothing is shared between rows, so
  // these are safe to spread across multiple workers.
  test.describe.configure({ mode: 'parallel' });

  for (const priority of PRIORITIES) {
    test(`Change Priority to "${priority}"`, async ({ page }) => {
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

      await changeCasePriority(page, priority);
      await verifyCaseOwnerAndPriorityInSalesforce(result.caseNumber, { priority });
    });
  }
});
