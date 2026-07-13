import * as XLSX from 'xlsx';
import * as path from 'path';

const TARGET_ENV = process.env.TARGET_ENV;

if (!TARGET_ENV) {
  throw new Error('TARGET_ENV is not set. Make sure playwright.config.ts has run and set process.env.TARGET_ENV.');
}

/**
 * Reads a sheet from a workbook in ../data/.
 *
 * By default, filters rows to execute === 'yes' && Org === TARGET_ENV,
 * which is what per-environment test-data sheets expect.
 *
 * Pass applyEnvFilter = false for sheets that aren't test-data rows (e.g.
 * a rules/config table that has no `execute` or `Org` columns) - otherwise
 * every row gets silently filtered out since those columns won't exist.
 */
export function readExcelData(fileName: string, sheetName: string, applyEnvFilter = true) {
  const filePath = path.resolve(__dirname, `../data/${fileName}`);
  const workbook = XLSX.readFile(filePath);
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) {
    throw new Error(`Sheet "${sheetName}" not found in ${fileName}`);
  }
  const allData = XLSX.utils.sheet_to_json(sheet) as any[];

  if (!applyEnvFilter) {
    return allData;
  }
  return allData.filter((row) => row.execute === 'yes' && row.Org === TARGET_ENV);
}