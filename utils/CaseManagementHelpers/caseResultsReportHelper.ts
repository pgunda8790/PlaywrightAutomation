import path from 'path';
import fs from 'fs';
import ExcelJS from 'exceljs';
import type { TestInfo } from '@playwright/test';
import { readExcelData } from '../excelReader';
import { createFlowState } from '../flowStateManager';

// Maps each case-creation spec file to the Combinations sheet it reads in
// data/caseManagement_test_data.xlsx - the same three record types wired up
// in caseCreation_Admissions.spec.ts, caseCreation_FinancialAid.spec.ts, and
// caseCreation_StudentServices.spec.ts.
export const SHEET_BY_SPEC_FILE: Record<string, string> = {
  'caseCreation_Admissions.spec.ts': 'Admissions Combinations',
  'caseCreation_FinancialAid.spec.ts': 'Financial Aid Combinations',
  'caseCreation_StudentServices.spec.ts': 'Student Services Combinations',
};

// Every Combinations sheet shares this exact column layout (see the three
// spec files above) - fixed rather than inferred from a row's own keys,
// since a blank cell (e.g. an empty reasonForRequest) is dropped by
// XLSX.utils.sheet_to_json entirely rather than kept as an empty string, so
// the first row can't be trusted to carry every column that appears later.
const COMBINATION_COLUMNS = ['execute', 'recordType', 'type', 'caseReason', 'origin', 'expectedOwner', 'priority', 'user', 'reasonForRequest'];

type ResultValue = 'Pass' | 'Fail' | 'Skipped' | 'Not Run' | 'Not Executed';

// Same light-fill/dark-font styling convention as Excelreportwriter.ts's
// STATUS_COLORS (License Validation's report) - green/red for a real
// pass/fail, orange for anything that isn't a verdict on this combination
// (never executed, or filtered out of the run entirely).
const RESULT_COLORS: Record<ResultValue, { fill: string; font: string }> = {
  Pass: { fill: 'FFC6EFCE', font: 'FF006100' },
  Fail: { fill: 'FFFFC7CE', font: 'FF9C0006' },
  Skipped: { fill: 'FFFFE0B2', font: 'FFE65100' },
  'Not Run': { fill: 'FFFFE0B2', font: 'FFE65100' },
  'Not Executed': { fill: 'FFFFE0B2', font: 'FFE65100' },
};

interface LatestRunRecord {
  status: string;
  stop: number;
}

function formatTimestamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// Persists each combination test's own outcome the moment it finishes, keyed
// "<spec file>::<[Case N/Total] index>" - read back by addResultsSheet via
// readRecordedResults() to build the Result column.
//
// Deliberately NOT derived by re-reading reports/allure-results after the
// fact (an earlier version did this): allure-playwright writes that test's
// own result.json asynchronously, with no guarantee it lands before this
// same test's own afterAll hook runs - confirmed live, where the Results
// report was written 128ms *before* allure-playwright finished writing the
// very result.json it was trying to read, producing "Not Run" for a test
// that had, in fact, just passed. flowStateManager's createFlowState gives a
// synchronous, lock-protected read-modify-write that's safe across multiple
// worker *processes* too (same mechanism trackCreatedCase already relies on
// in caseCreationHelper.ts) - recordCaseResult's own write is what the data
// depends on, not a separate reporter's.
const resultsFlow = createFlowState('caseManagementResultsFlowState.json');

// Call from a test.afterEach() in the same describe block as the
// [Case N/Total] combination tests, passing testInfo.title and
// testInfo.status.
export function recordCaseResult(specFileName: string, testTitle: string, status: string): void {
  const caseMatch = testTitle.match(/^\[Case (\d+)\/\d+\]/);
  if (!caseMatch) return;

  const key = `${specFileName}::${caseMatch[1]}`;
  resultsFlow.updateValue(key, (): LatestRunRecord => ({ status, stop: Date.now() }));
}

export function readRecordedResults(): Map<string, LatestRunRecord> {
  const state = resultsFlow.readState();
  const records = new Map<string, LatestRunRecord>();
  for (const [key, value] of Object.entries(state)) {
    if (value && typeof value === 'object' && typeof (value as LatestRunRecord).status === 'string') {
      records.set(key, value as LatestRunRecord);
    }
  }
  return records;
}

function styleHeaderRow(row: ExcelJS.Row): void {
  row.eachCell((cell: ExcelJS.Cell) => {
    cell.font = { name: 'Arial', bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
}

// Adds one worksheet to `workbook` - the same rows as `sheetName` in
// caseManagement_test_data.xlsx, plus a color-coded "Result" column
// (green/red/orange) and a "Date Created" column derived from `runRecords`.
// `fileName` must be one of SHEET_BY_SPEC_FILE's keys - it's the lookup
// prefix runRecords was keyed with.
export function addResultsSheet(workbook: ExcelJS.Workbook, fileName: string, sheetName: string, runRecords: Map<string, LatestRunRecord>): void {
  const allRows = readExcelData('caseManagement_test_data.xlsx', sheetName, false) as Record<string, unknown>[];

  const columns = [...COMBINATION_COLUMNS, 'Result', 'Date Created'];
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = columns.map(key => ({ header: key, key, width: key === 'reasonForRequest' || key === 'Date Created' ? 20 : 16 }));
  styleHeaderRow(sheet.getRow(1));

  let executedIndex = 0;
  for (const row of allRows) {
    let result: ResultValue;
    let dateCreated = '';

    if (row.execute !== 'yes') {
      result = 'Not Executed';
    } else {
      executedIndex += 1;
      const record = runRecords.get(`${fileName}::${executedIndex}`);
      result = !record ? 'Not Run' : record.status === 'passed' ? 'Pass' : record.status === 'skipped' ? 'Skipped' : 'Fail';
      dateCreated = record ? formatTimestamp(record.stop) : '';
    }

    const excelRow = sheet.addRow({ ...row, Result: result, 'Date Created': dateCreated });

    const colors = RESULT_COLORS[result];
    const resultCell = excelRow.getCell('Result');
    resultCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colors.fill } };
    resultCell.font = { name: 'Arial', bold: true, size: 10, color: { argb: colors.font } };
    resultCell.alignment = { horizontal: 'center' };
  }

  sheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + columns.length)}1` };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

// Builds one workbook with all three record types as separate tabs - same
// shape as the input data/caseManagement_test_data.xlsx (one tab per record
// type) rather than three separate single-tab files. Every case-creation
// spec's own afterAll calls this (not just addResultsSheet for its own
// sheet), so running any one of them alone still attaches the full picture:
// its own tab reflects this run, the other two reflect whatever was last
// recorded for them in caseManagementResultsFlowState.json (persists across
// runs/processes, so this works even though only one record type's tests
// actually ran just now).
export function buildCombinedResultsWorkbook(runRecords: Map<string, LatestRunRecord>): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Case Management Results Report';
  workbook.created = new Date();

  for (const [fileName, sheetName] of Object.entries(SHEET_BY_SPEC_FILE)) {
    addResultsSheet(workbook, fileName, sheetName, runRecords);
  }

  return workbook;
}

// Serializes writes to the fixed results file below across multiple worker
// *processes* (the --workers=5 batch script can have more than one
// case-creation spec's afterAll finish around the same moment, each trying
// to overwrite the same path) - reusing flowStateManager's lock-directory
// mechanism (the same one trackCreatedCase relies on) purely for its locking
// side effect, via a dedicated, otherwise-unused state file.
const resultsFileLock = createFlowState('caseManagementResultsFileLock.json');

// Writes `workbook` to a single fixed path (reports/caseManagement-results/
// <baseName>.xlsx, overwritten every run rather than one new timestamped
// file per run - this used to accumulate dozens of stale copies) and
// attaches it to `testInfo`. Attached from a buffer (not
// workbook.xlsx.writeFile + a path-based attach) so the attachment doesn't
// depend on the on-disk file surviving long enough for allure-playwright's
// own copy step to run - same ENOENT race (AV scanning, OneDrive sync) that
// Screenshothooks.ts's Word Report attachment avoids the same way.
//
// The on-disk write is best-effort and independent of the attachment: this
// exact file has repeatedly been left open in Excel during this project's
// own development, which makes fs.writeFileSync throw EBUSY/EPERM on
// Windows - that must never fail the test or skip the Allure attachment,
// which only needs the buffer, not this file.
export async function writeAndAttachResultsWorkbook(testInfo: TestInfo, workbook: ExcelJS.Workbook, baseName: string, attachmentLabel: string): Promise<void> {
  const outDir = path.join(process.cwd(), 'reports', 'caseManagement-results');
  fs.mkdirSync(outDir, { recursive: true });
  const outputPath = path.join(outDir, `${baseName}.xlsx`);
  // Where the fresh results land if outputPath is locked - an unmissable
  // name rather than a console warning someone could easily scroll past, so
  // a teammate browsing this folder sees there's a newer result instead of
  // silently trusting a stale main file. Deleted automatically below the
  // moment a later run successfully writes outputPath again, so it's only
  // ever present while the lock actually persists, not permanent clutter.
  const staleFallbackPath = path.join(outDir, `${baseName}_NEWER_RESULTS_MAIN_FILE_IS_STALE.xlsx`);

  // Buffer.from(...) rewraps exceljs's own Buffer (a stale @types/node copy
  // in its dependency tree, distinct from this project's Buffer type) into
  // one TypeScript here will actually accept.
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

  resultsFileLock.updateValue('lock', () => {
    try {
      fs.writeFileSync(outputPath, buffer);
      console.log(`${attachmentLabel} written to: ${outputPath}`);
      if (fs.existsSync(staleFallbackPath)) fs.unlinkSync(staleFallbackPath);
    } catch (err) {
      console.warn(`Could not write ${outputPath} (likely open in Excel) - writing fresh results to ${staleFallbackPath} instead so they aren't lost. Close the Excel file so future runs can update it directly: ${(err as Error).message}`);
      try {
        fs.writeFileSync(staleFallbackPath, buffer);
      } catch (fallbackErr) {
        console.warn(`Could not write fallback file ${staleFallbackPath} either - only the Allure attachment below has this run's results: ${(fallbackErr as Error).message}`);
      }
    }
    return true;
  });

  await testInfo.attach(attachmentLabel, {
    body: buffer,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
