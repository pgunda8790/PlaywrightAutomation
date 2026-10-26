import path from 'path';
import fs from 'fs';
import { test } from '@playwright/test';
import ExcelJS from 'exceljs';
import { readExcelData } from '../utils/excelReader';

// Maps each case-creation spec file to the Combinations sheet it reads in
// data/caseManagement_test_data.xlsx - the same three record types wired up
// in caseCreation_Admissions.spec.ts, caseCreation_FinancialAid.spec.ts, and
// caseCreation_StudentServices.spec.ts.
const SHEET_BY_SPEC_FILE: Record<string, string> = {
  'caseCreation_Admissions.spec.ts': 'Admissions Combinations',
  'caseCreation_FinancialAid.spec.ts': 'Financial Aid Combinations',
  'caseCreation_StudentServices.spec.ts': 'Student Services Combinations',
};

// Every Combinations sheet shares this exact column layout (see the three
// spec files above) - fixed rather than inferred from a row's own keys,
// since a blank cell (e.g. an empty reasonForRequest) is dropped by
// XLSX.utils.sheet_to_json entirely rather than kept as an empty string, so
// the first row can't be trusted to carry every column that appears later.
const COMBINATION_COLUMNS = ['Org', 'execute', 'recordType', 'type', 'caseReason', 'origin', 'user', 'reasonForRequest'];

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

// Scans every Allure result Playwright has ever written for the three
// case-creation spec files (reports/allure-results accumulates across every
// run, not just the most recent one) and keeps only the latest attempt per
// "<spec file>::<[Case N/Total] index>" - so a combination that was run
// today reports today's outcome even if it was run (and maybe failed)
// months ago, without needing a live hook into whichever run is currently
// executing.
function readLatestRunRecords(): Map<string, LatestRunRecord> {
  const resultsDir = path.join(process.cwd(), 'reports', 'allure-results');
  const records = new Map<string, LatestRunRecord>();
  if (!fs.existsSync(resultsDir)) return records;

  for (const file of fs.readdirSync(resultsDir)) {
    if (!file.endsWith('-result.json')) continue;

    let data: { fullName?: string; name?: string; status?: string; stop?: number };
    try {
      data = JSON.parse(fs.readFileSync(path.join(resultsDir, file), 'utf-8'));
    } catch {
      continue; // Malformed/partially-written file - skip rather than fail the whole report.
    }

    const fullName = data.fullName ?? '';
    const specFile = Object.keys(SHEET_BY_SPEC_FILE).find(f => fullName.includes(f));
    if (!specFile) continue;

    const caseMatch = (data.name ?? '').match(/^\[Case (\d+)\/\d+\]/);
    if (!caseMatch || !data.status) continue;

    const key = `${specFile}::${caseMatch[1]}`;
    const stop = data.stop ?? 0;
    const existing = records.get(key);
    if (!existing || stop > existing.stop) {
      records.set(key, { status: data.status, stop });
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

// Builds a results workbook - one sheet per record type, each the same rows
// as its source Combinations sheet plus a color-coded "Result" column
// (green/red/orange) and a "Date Created" column - and attaches it to this
// test, the same way Licensevalidation.spec.ts attaches its own report. Run
// this after the case-creation spec files (see package.json's
// test:casemgmt:report script) so their Allure results are already on disk.
test('Generate Case Management combinations results report', async ({}, testInfo) => {
  const runRecords = readLatestRunRecords();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Case Management Results Report';
  workbook.created = new Date();

  const columns = [...COMBINATION_COLUMNS, 'Result', 'Date Created'];

  for (const [fileName, sheetName] of Object.entries(SHEET_BY_SPEC_FILE)) {
    const allRows = readExcelData('caseManagement_test_data.xlsx', sheetName, false) as Record<string, unknown>[];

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

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(process.cwd(), 'reports', 'caseManagement-results');
  fs.mkdirSync(outDir, { recursive: true });
  const outputPath = path.join(outDir, `CaseManagement_Results_${timestamp}.xlsx`);
  await workbook.xlsx.writeFile(outputPath);
  console.log(`Case Management results report written to: ${outputPath}`);

  await testInfo.attach('Case Management Results Report', { path: outputPath });
});
