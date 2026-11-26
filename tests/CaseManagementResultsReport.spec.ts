import { test } from '@playwright/test';
import { readRecordedResults, buildCombinedResultsWorkbook, writeAndAttachResultsWorkbook } from '../utils/CaseManagementHelpers/caseResultsReportHelper';

// Builds a results workbook - one tab per record type (Admissions, Financial
// Aid, Student Services), each the same rows as its source Combinations
// sheet in data/caseManagement_test_data.xlsx plus a color-coded "Result"
// column (green/red/orange) and a "Date Created" column - and attaches it to
// this test, the same way Licensevalidation.spec.ts attaches its own report.
//
// Each case-creation spec file (caseCreation_Admissions.spec.ts,
// caseCreation_FinancialAid.spec.ts, caseCreation_StudentServices.spec.ts)
// already attaches this exact same combined workbook from a test.afterAll()
// in its own describe block, so running any one of them alone already shows
// the full picture (its own tab fresh, the other two whatever was last
// recorded) in that same Allure run. This spec exists for regenerating/
// viewing the report on demand without running any case-creation tests.
test('Generate Case Management combinations results report', async ({}, testInfo) => {
  const runRecords = readRecordedResults();
  const workbook = buildCombinedResultsWorkbook(runRecords);

  await writeAndAttachResultsWorkbook(testInfo, workbook, 'CaseManagement_Results', 'Case Management Results Report');
});

