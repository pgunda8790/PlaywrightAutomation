import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import { readExcelData } from '../../../utils/excelReader';
import {
  navigateToNewCaseForm,
  createCase,
  verifyCaseOwnerInUI,
  verifyCaseAppearsInList,
  verifyCaseInSalesforce,
  trackCreatedCase,
  CaseCombination,
} from '../../../utils/CaseManagementHelpers/caseCreationHelper';
import { recordCaseResult, readRecordedResults, buildCombinedResultsWorkbook, writeAndAttachResultsWorkbook } from '../../../utils/CaseManagementHelpers/caseResultsReportHelper';

const SPEC_FILE_NAME = 'caseCreation_StudentServices.spec.ts';
const SHEET_NAME = 'Student Services Combinations';

// Every row of data/caseManagement_test_data.xlsx ("Student Services
// Combinations" sheet) is one Type/Case Reason/Origin/Record Type combination
// to create and verify. See that workbook's "Notes" sheet for the valid
// Type->Case Reason pairs per Record Type (each one is enforced by a
// Salesforce validation rule) before adding more rows.
interface CaseCreationRow {
  recordType: string;
  type: string;
  caseReason: string;
  origin: string;
  expectedOwner: string;
  priority: string;
  user: string;
  reasonForRequest?: string;
}

// This sheet has no Org column - every execute === 'yes' row runs against
// whichever org TARGET_ENV (playwright.config.ts) points at, so the same
// combinations work unchanged across sptest/ueptest/etc. (passing
// applyEnvFilter = false skips readExcelData's own default execute/Org
// filter, which the Orientation suite's sheets still rely on elsewhere).
const allRows = readExcelData('caseManagement_test_data.xlsx', SHEET_NAME, false) as (CaseCreationRow & { execute: string })[];
const rows = allRows.filter(row => row.execute === 'yes');

// Map the raw spreadsheet rows onto the CaseCombination shape the helper
// functions expect. Excel leaves a blank cell as undefined already, but the
// `|| undefined` guards against it coming back as an empty string instead.
const COMBINATIONS: CaseCombination[] = rows.map(row => ({
  recordType: row.recordType,
  type: row.type,
  caseReason: row.caseReason,
  origin: row.origin,
  accountName: row.user,
  expectedOwner: row.expectedOwner,
  priority: row.priority,
  reasonForRequest: row.reasonForRequest || undefined,
}));

test.describe('Case Management - New Case Creation (Student Services)', () => {
  // Each test creates its own Case and nothing is shared between rows (no
  // common record, no ordering dependency), so these are safe to spread
  // across multiple workers instead of running strictly one-at-a-time.
  test.describe.configure({ mode: 'parallel' });

  // One generated test per combination row - each test independently logs
  // in, creates its own Case through the UI, and verifies it both in the UI
  // and in Salesforce directly.
  for (const [index, combo] of COMBINATIONS.entries()) {
    const reasonForRequestLabel = combo.reasonForRequest ? ` | Reason for Request="${combo.reasonForRequest}"` : '';
    test(`[Case ${index + 1}/${COMBINATIONS.length}] Record Type="${combo.recordType}" | Type="${combo.type}" | Case Reason="${combo.caseReason}"${reasonForRequestLabel}`, async ({ page }) => {
      // Login + case creation under normal Salesforce latency routinely runs
      // past Playwright's default 120s test timeout - when that default hits,
      // Playwright force-closes the page mid-action rather than failing a
      // single assertion, which is far harder to diagnose than a plain
      // timeout.
      test.setTimeout(180000);

      await test.step('Login to Salesforce', async () => {
        await loginSF(page);
        await page.waitForLoadState('domcontentloaded');
        await page.waitForTimeout(5000);
      });

      // Opens the Service Console, starts a New Case, and picks the
      // combination's Record Type on the picker screen.
      await navigateToNewCaseForm(page, combo);

      // Fills in the rest of the New Case form (Subject, Account Name, Type,
      // Case Reason, Origin, and any record-type-specific fields) and saves.
      const result = await createCase(page, combo);
      expect(result.caseNumber, 'Case was saved but no Case Number could be read back from the confirmation toast').toBeTruthy();

      // Tracked as soon as the Case exists in Salesforce — not after the
      // verification steps below — so a later failure in this same test (a
      // failed assertion) still leaves the Case discoverable for cleanup
      // instead of silently orphaning it untracked in the shared sandbox.
      trackCreatedCase({ caseNumber: result.caseNumber, url: result.url, ...combo });

      // Confirms the Case Owner the assignment rule set is shown correctly on
      // the record page that's still open right after save (UI-only check).
      // Expected owner comes straight from the data sheet's "expectedOwner"
      // column rather than being recomputed here.
      await verifyCaseOwnerInUI(page, combo.expectedOwner);

      // Confirms the new Case shows up in the Cases list view (a UI-level check).
      //await verifyCaseAppearsInList(page, result.caseNumber);
      // Re-reads the Case straight from Salesforce via REST API and checks
      // every field we set actually landed as expected (an API-level check,
      // independent of what the UI displays).
      await verifyCaseInSalesforce(combo, result);
    });
  }

  // Records this test's own outcome the moment it finishes - read back by
  // afterAll below via readRecordedResults(). Deliberately not derived from
  // reports/allure-results after the fact (an earlier version did that) -
  // allure-playwright writes a test's own result.json asynchronously, with
  // no guarantee it lands before this same test's own afterAll hook runs
  // (confirmed live: the Results report was generated 128ms *before*
  // allure-playwright finished writing the very result.json it needed,
  // reporting "Not Run" for a test that had just passed).
  test.afterEach(({}, testInfo) => {
    recordCaseResult(SPEC_FILE_NAME, testInfo.title, testInfo.status ?? 'unknown');
  });

  // afterAll (not a trailing sibling test) because this describe block runs
  // its combinations in `mode: 'parallel'` - Playwright only guarantees
  // "after every test in this describe block" ordering via afterAll; a
  // plain test placed after the block is not guaranteed to run last once
  // parallel scheduling is in play (confirmed live: it ran first). Attaches
  // the same combined, all-three-record-types workbook every case-creation
  // spec attaches (one tab per type, same shape as the input data sheet) -
  // this run's own tab is fresh, the other two reflect whatever was last
  // recorded for them (caseManagementResultsFlowState.json persists across
  // runs) - so running this spec file alone still shows the full picture, no
  // separate spec file needed.
  test.afterAll(async ({}, testInfo) => {
    const runRecords = readRecordedResults();
    const workbook = buildCombinedResultsWorkbook(runRecords);

    await writeAndAttachResultsWorkbook(testInfo, workbook, 'CaseManagement_Results', 'Case Management Results Report');
  });
});
