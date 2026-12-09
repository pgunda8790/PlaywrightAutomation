import path from 'path';
import { Document, Packer, Paragraph, ImageRun, HeadingLevel, AlignmentType, TextRun } from 'docx';

/**
 * Private handoff folder: per-step screenshots/metadata are written here
 * (keyed by `${testId}-${retry}`, matching testInfo.testId / TestCase.id)
 * instead of via testInfo.attach(), so they stay out of the Allure report
 * (which would otherwise surface every attach() call) while still letting
 * WordreportReporter's onEnd (running in a separate process after the run)
 * read them back off disk to build the combined per-spec-file doc.
 */
export const STEP_BRIDGE_DIR = path.join(process.cwd(), 'reports', '.word-tmp');

export interface StepRecord {
  index: number;
  action: string;
  detail?: string;
  status: 'passed' | 'failed';
  error: string | null;
  screenshot?: Buffer;
  consoleLogs?: string[];
}

const MAX_IMAGE_WIDTH = 600;
const FALLBACK_HEIGHT = 338; // 16:9 fallback if dimensions can't be read
const PASS_COLOR = '2E7D32';
const FAIL_COLOR = 'C62828';

function getPngDimensions(buffer: Buffer): { width: number; height: number } {
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

/** Builds a single-test Word document (title + one paragraph/screenshot per step). */
export async function buildWordReportBuffer(
  testTitle: string,
  status: string,
  steps: StepRecord[],
): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      text: `${testTitle} — ${status.toUpperCase()}`,
      heading: HeadingLevel.TITLE,
    }),
  ];

  for (const step of steps) {
    const statusColor = step.status === 'failed' ? FAIL_COLOR : PASS_COLOR;

    children.push(
      new Paragraph({
        children: [
          new TextRun({ text: `Step ${step.index}: ${step.action} — `, bold: true, size: 22 }),
          new TextRun({ text: step.status.toUpperCase(), bold: true, size: 22, color: statusColor }),
        ],
        spacing: { before: 200, after: 50 },
      }),
    );

    // De-emphasized technical detail (the raw locator) under the friendly
    // title above — kept for debugging, out of the way for a non-technical
    // reader skimming the bold line.
    if (step.detail) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: step.detail, italics: true, size: 16, color: '888888' })],
          spacing: { after: 60 },
        }),
      );
    }

    if (step.status === 'failed' && step.error) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `Failed: ${step.error}`, italics: true, size: 20, color: FAIL_COLOR })],
          spacing: { after: 100 },
        }),
      );
    }

    // Console output captured since the previous step/action — the only
    // signal available for backend-only checks (a SOQL query, a record
    // diff, …) where the screenshot itself doesn't change.
    if (step.consoleLogs && step.consoleLogs.length > 0) {
      children.push(
        ...step.consoleLogs.map(
          line =>
            new Paragraph({
              children: [new TextRun({ text: line, font: 'Consolas', size: 18, color: '555555' })],
              spacing: { after: 20 },
            }),
        ),
      );
    }

    if (step.screenshot) {
      const dimensions = getPngDimensions(step.screenshot);
      const scale = dimensions.width ? Math.min(1, MAX_IMAGE_WIDTH / dimensions.width) : 1;
      const width = Math.round((dimensions.width || MAX_IMAGE_WIDTH) * scale);
      const height = Math.round((dimensions.height || FALLBACK_HEIGHT) * scale);

      children.push(
        new Paragraph({
          children: [
            new ImageRun({
              data: step.screenshot,
              transformation: { width, height },
              type: 'png',
            }),
          ],
          alignment: AlignmentType.CENTER,
          spacing: { after: 200 },
        }),
      );
    }
  }

  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}
