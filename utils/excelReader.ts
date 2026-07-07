import * as XLSX from 'xlsx';
import * as path from 'path';

const TARGET_ENV = process.env.TARGET_ENV;

if (!TARGET_ENV) {
  throw new Error('TARGET_ENV is not set. Make sure playwright.config.ts has run and set process.env.TARGET_ENV.');
}

export function readExcelData(fileName: string, sheetName: string) {
  const filePath = path.resolve(__dirname, `../data/${fileName}`);
  const workbook = XLSX.readFile(filePath);
  const sheet = workbook.Sheets[sheetName];
  const allData = XLSX.utils.sheet_to_json(sheet) as any[];
  return allData.filter(row => row.execute === 'yes' && row.Org === TARGET_ENV);
}