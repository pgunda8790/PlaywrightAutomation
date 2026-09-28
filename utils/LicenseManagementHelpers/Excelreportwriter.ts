import ExcelJS from 'exceljs';
import path from 'path';
import fs from 'fs';
import type { ResultRow } from './Licensereportprinter';

const STATUS_COLORS: Record<ResultRow['status'], { fill: string; font: string }> = {
  MATCH: { fill: 'FFC6EFCE', font: 'FF006100' },
  MISMATCH: { fill: 'FFFFC7CE', font: 'FF9C0006' },
  'NO MATCH FOUND': { fill: 'FFFFEB9C', font: 'FF9C6500' },
  'NO USER FOUND': { fill: 'FFFFEB9C', font: 'FF9C6500' },
  IGNORED: { fill: 'FFD9D9D9', font: 'FF808080' },
};

const HEADER_FILL: ExcelJS.FillPattern = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1F4E78' },
};

function styleHeaderRow(row: ExcelJS.Row): void {
  row.eachCell((cell: ExcelJS.Cell) => {
    cell.font = { name: 'Arial', bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = HEADER_FILL;
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
      bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
      left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
      right: { style: 'thin', color: { argb: 'FFD9D9D9' } },
    };
  });
}

/**
 * Writes a license validation report to an .xlsx file: a Summary sheet with
 * counts, and a Results sheet listing every record with its actual vs
 * expected Profile, which rule decided it, and a color-coded status.
 */
export async function writeExcelReport(results: ResultRow[], outputPath: string): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'License Validation';
  workbook.created = new Date();

  // --- Summary sheet ---
  const summarySheet = workbook.addWorksheet('Summary');
  summarySheet.columns = [{ width: 32 }, { width: 16 }];

  const summary = {
    total: results.length,
    match: results.filter((r) => r.status === 'MATCH').length,
    mismatch: results.filter((r) => r.status === 'MISMATCH').length,
    noMatchFound: results.filter((r) => r.status === 'NO MATCH FOUND').length,
    noUserFound: results.filter((r) => r.status === 'NO USER FOUND').length,
    ignored: results.filter((r) => r.status === 'IGNORED').length,
  };

  summarySheet.getCell('A1').value = 'License Assignment Validation — Summary';
  summarySheet.getCell('A1').font = { name: 'Arial', bold: true, size: 14, color: { argb: 'FF1F4E78' } };
  summarySheet.mergeCells('A1:B1');

  summarySheet.getCell('A2').value = `Run at: ${new Date().toLocaleString()}`;
  summarySheet.getCell('A2').font = { name: 'Arial', italic: true, size: 9, color: { argb: 'FF808080' } };
  summarySheet.mergeCells('A2:B2');

  const summaryRows: Array<[string, number, { fill: string; font: string } | null]> = [
    ['Total Records', summary.total, null],
    ['MATCH', summary.match, STATUS_COLORS.MATCH],
    ['MISMATCH', summary.mismatch, STATUS_COLORS.MISMATCH],
    ['NO MATCH FOUND', summary.noMatchFound, STATUS_COLORS['NO MATCH FOUND']],
    ['NO USER FOUND', summary.noUserFound, STATUS_COLORS['NO USER FOUND']],
    ['IGNORED', summary.ignored, STATUS_COLORS.IGNORED],
  ];

  let r = 4;
  for (const [label, value, colors] of summaryRows) {
    const labelCell = summarySheet.getCell(`A${r}`);
    const valueCell = summarySheet.getCell(`B${r}`);
    labelCell.value = label;
    valueCell.value = value;
    labelCell.font = { name: 'Arial', bold: true, size: 11 };
    valueCell.font = { name: 'Arial', size: 11 };
    valueCell.alignment = { horizontal: 'center' };
    if (colors) {
      labelCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colors.fill } };
      valueCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colors.fill } };
      labelCell.font = { name: 'Arial', bold: true, size: 11, color: { argb: colors.font } };
      valueCell.font = { name: 'Arial', bold: true, size: 11, color: { argb: colors.font } };
    }
    r++;
  }

  // --- Results sheet ---
  const resultsSheet = workbook.addWorksheet('Results');
  resultsSheet.columns = [
    { header: 'BUID', key: 'buid', width: 16 },
    { header: 'Name', key: 'name', width: 32 },
    { header: 'Billing Career', key: 'billingCareer', width: 15 },
    { header: 'School/College', key: 'schoolCollege', width: 15 },
    { header: 'Academic Plan', key: 'academicPlan', width: 15 },
    { header: 'Created Date', key: 'CreatedDate', width: 24 },
    { header: 'LastModifiedDate', key: 'LastModifiedDate', width: 24 },
    { header: 'Actual Profile', key: 'actualProfile', width: 28 },
    { header: 'Expected Profile', key: 'expectedProfile', width: 28 },
    { header: 'Winning Rule', key: 'winningRuleLabel', width: 22 },
    { header: 'Priority', key: 'winningPriority', width: 10 },
    { header: 'Status', key: 'status', width: 18 },
  ];
  styleHeaderRow(resultsSheet.getRow(1));

  for (const row of results) {
    const excelRow = resultsSheet.addRow({
      buid: row.buid,
      name: row.name,
      billingCareer: row.billingCareer || '(blank)',
      schoolCollege: row.schoolCollege || '(blank)',
      academicPlan: row.academicPlan || '(blank)',
      LastModifiedDate: row.LastModifiedDate || '(blank)',
      CreatedDate: row.CreatedDate || '(blank)',
      actualProfile: row.actualProfile ?? '(none)',
      expectedProfile: row.expectedProfile ?? '(none)',
      winningRuleLabel: row.winningRuleLabel ?? '(no rule matched)',
      winningPriority: row.winningPriority ?? '',
      status: row.status,
    });

    const colors = STATUS_COLORS[row.status];
    const statusCell = excelRow.getCell('status');
    statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colors.fill } };
    statusCell.font = { name: 'Arial', bold: true, size: 10, color: { argb: colors.font } };
    statusCell.alignment = { horizontal: 'center' };

    excelRow.eachCell((cell: ExcelJS.Cell) => {
      cell.font = cell.font ?? { name: 'Arial', size: 10 };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        right: { style: 'thin', color: { argb: 'FFD9D9D9' } },
      };
    });
  }

  resultsSheet.autoFilter = { from: 'A1', to: `L1` };
  resultsSheet.views = [{ state: 'frozen', ySplit: 1 }];

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await workbook.xlsx.writeFile(outputPath);
  return outputPath;
}