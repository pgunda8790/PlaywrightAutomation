import { test, expect } from '@playwright/test';
import '../../utils/Screenshothooks';
import { loginSF } from '../../utils/auth';
import { readExcelData } from '../../utils/excelReader';
import {
  navigateToNewCaseForm,
  createCase,
  verifyCaseOwnerInUI,
  getExpectedCaseOwner,
  verifyCaseAppearsInList,
  verifyCaseInSalesforce,
  advanceCaseThroughStatusPath,
  trackCreatedCase,
  CaseCombination,
} from '../../utils/CaseManagementHelpers/caseCreationHelper';

// Every row of data/caseManagement_test_data.xlsx ("Admissions
// Combinations" sheet) is one Type/Case Reason/Origin/Record Type combination
// to create and verify. See that workbook's "Notes" sheet for the valid
// Type->Case Reason pairs per Record Type (each one is enforced by a
// Salesforce validation rule) before adding more rows.
interface CaseCreationRow {
  recordType: string;
  type: string;
  caseReason: string;
  origin: string;
  user: string;
  reasonForRequest?: string;
}

// Org column in the sheet is no longer used to filter rows - every
// execute === 'yes' row runs against whichever org TARGET_ENV points at, so
// the same combinations work unchanged across sptest/ueptest/etc. (passing
// applyEnvFilter = false skips readExcelData's own default Org === TARGET_ENV
// filter, which the Orientation suite still relies on elsewhere).
const allRows = readExcelData('caseManagement_test_data.xlsx', 'Admissions Combinations', false) as (CaseCreationRow & { execute: string })[];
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
  reasonForRequest: row.reasonForRequest || undefined,
}));

test.describe('Case Management - New Case Creation (Admissions)', () => {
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
      // Login + case creation + 4 Status path transitions (each with its own
      // dialog waits and up to a 45s retry budget) routinely runs past
      // Playwright's default 120s test timeout under normal Salesforce
      // latency - when that default hits, Playwright force-closes the page
      // mid-action rather than failing a single assertion, which is far
      // harder to diagnose than a plain timeout.
      test.setTimeout(300000);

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
      // verification/Status-path steps below — so a later failure in this
      // same test (a flaky status-path transition, a failed assertion) still
      // leaves the Case discoverable for cleanup instead of silently
      // orphaning it untracked in the shared sandbox.
      trackCreatedCase({ caseNumber: result.caseNumber, url: result.url, ...combo });

      // Confirms the Case Owner the assignment rule set is shown correctly on
      // the record page that's still open right after save (UI-only check).
      // Expected owner depends on Case Origin: Email cases stay with the
      // "CRM Test Automation" integration user, Walk-In and Web cases route
      // to the "Financial Assistance" queue.
      await verifyCaseOwnerInUI(page, getExpectedCaseOwner(combo.origin, combo.recordType));

      // Confirms the new Case shows up in the Cases list view (a UI-level check).
      //await verifyCaseAppearsInList(page, result.caseNumber);
      // Re-reads the Case straight from Salesforce via REST API and checks
      // every field we set actually landed as expected (an API-level check,
      // independent of what the UI displays).
      await verifyCaseInSalesforce(combo, result);

      // Drives the still-open Case's Status path through to Closed, checking
      // the UI reflects each transition as it happens.
      await advanceCaseThroughStatusPath(page, result.caseNumber);
    });
  }

});
