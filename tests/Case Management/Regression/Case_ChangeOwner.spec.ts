import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import {
  navigateToNewCaseForm,
  createCase,
  verifyCaseOwnerInUI,
  trackCreatedCase,
  CaseCombination,
} from '../../../utils/CaseManagementHelpers/caseCreationHelper';
import { changeCaseOwner, verifyCaseOwnerAndPriorityInSalesforce } from '../../../utils/CaseManagementHelpers/caseEditHelper';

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
  // Web-origin Financial Aid cases route to this queue - see the
  // "expectedOwner" column/Notes in caseManagement_test_data.xlsx, which this
  // hardcoded combo mirrors since it isn't read from that sheet.
  expectedOwner: 'Financial Assistance',
};

// The User this org's assignment rule already routes Email-origin Cases to -
// reused here as a known-good User to change ownership to, rather than
// inventing a new one.
const TARGET_USER = 'CRM Test Automation';

test.describe('Case Management - Changing Case Owner', () => {
  test('Case Owner can be changed from the assignment-rule Queue to a User, and back to a Queue', async ({ page }) => {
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

    const defaultOwner = combo.expectedOwner;
    await verifyCaseOwnerInUI(page, defaultOwner);

    // Queue -> User. Case Owner is a polymorphic lookup (confirmed live) - the
    // "Choose an object" type selector has to be switched to User first,
    // since it stays scoped to whichever type the Case's current Owner is.
    await changeCaseOwner(page, 'User', TARGET_USER, TARGET_USER);
    await verifyCaseOwnerAndPriorityInSalesforce(result.caseNumber, { ownerName: TARGET_USER, ownerType: 'User' });

    // User -> Queue (back to the original assignment-rule Queue) - proves the
    // type switch works in both directions, not just Queue->User.
    await changeCaseOwner(page, 'Queue', defaultOwner, defaultOwner);
    await verifyCaseOwnerAndPriorityInSalesforce(result.caseNumber, { ownerName: defaultOwner, ownerType: 'Queue' });
  });
});
