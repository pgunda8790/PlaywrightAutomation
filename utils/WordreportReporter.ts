import type { Reporter, TestCase, TestResult, FullResult } from '@playwright/test/reporter';
import fs from 'fs';
import path from 'path';
import { Document, Packer, Paragraph, ImageRun, HeadingLevel, AlignmentType, TextRun } from 'docx';
import { STEP_BRIDGE_DIR } from './wordReportBuilder';

/**
 * Reads PNG width/height directly from the file header — avoids depending
 * on the `image-size` package, whose v2 export map trips up TypeScript's
 * older `moduleResolution: "node"` setting ("Cannot find module 'image-size'
 * or its corresponding type declarations").
 *
 * PNG format: 8-byte signature, then the IHDR chunk holds a 4-byte width
 * and 4-byte height (big-endian) starting at byte offset 16. This is fixed
 * by the PNG spec and always true for Playwright's screenshot output.
 */
function getPngDimensions(buffer: Buffer): { width: number; height: number } {
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

interface StepRecord {
  base: string;
  index: number;
  action: string;
  detail?: string;
  status: 'passed' | 'failed' | 'unknown';
  error: string | null;
  screenshotPath?: string;
  consoleLogs?: string[];
}

interface TestEntry {
  testTitle: string;
  status: string;
  steps: StepRecord[];
}

const MAX_IMAGE_WIDTH = 600;
const FALLBACK_HEIGHT = 338; // 16:9 fallback if dimensions can't be read
const PASS_COLOR = '2E7D32';
const FAIL_COLOR = 'C62828';
const KNOWN_ISSUE_COLOR = 'F57F17';

function stepIndexFromBase(base: string): number {
  const match = base.match(/^step-(\d+)-/);
  return match ? parseInt(match[1], 10) : 0;
}

export default class WordReportReporter implements Reporter {
  private fileMap = new Map<string, TestEntry[]>();

  onBegin(): void {
    // Clear any stale bridge data left behind by a previous run that
    // crashed before reaching onEnd's cleanup.
    fs.rmSync(STEP_BRIDGE_DIR, { recursive: true, force: true });
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const filePath = test.location.file;
    const testDir = path.join(STEP_BRIDGE_DIR, `${test.id}-${result.retry}`);
    if (!fs.existsSync(testDir)) return;

    const stepsMap = new Map<string, StepRecord>();

    for (const fileName of fs.readdirSync(testDir)) {
      if (fileName.endsWith('.png')) {
        const base = fileName.replace(/\.png$/, '');
        const rec: StepRecord = stepsMap.get(base) ?? {
          base,
          index: stepIndexFromBase(base),
          action: 'unknown',
          status: 'unknown',
          error: null,
        };
        rec.screenshotPath = path.join(testDir, fileName);
        stepsMap.set(base, rec);
      } else if (fileName.endsWith('.meta.json')) {
        const base = fileName.replace(/\.meta\.json$/, '');
        try {
          const meta = JSON.parse(fs.readFileSync(path.join(testDir, fileName), 'utf-8')) as {
            action: string;
            detail?: string | null;
            status: 'passed' | 'failed';
            error: string | null;
            consoleLogs?: string[];
          };
          const rec: StepRecord = stepsMap.get(base) ?? {
            base,
            index: stepIndexFromBase(base),
            action: meta.action,
            status: meta.status,
            error: meta.error,
          };
          rec.action = meta.action;
          rec.detail = meta.detail ?? undefined;
          rec.status = meta.status;
          rec.error = meta.error;
          rec.consoleLogs = meta.consoleLogs;
          stepsMap.set(base, rec);
        } catch {
          // Malformed metadata; leave the step as 'unknown' rather than dropping the screenshot.
        }
      }
    }

    const steps = Array.from(stepsMap.values()).sort((a, b) => a.index - b.index);
    if (steps.length === 0) return;

    // test.fail() marks a test as expected to fail (e.g. a known, tracked
    // bug) — Playwright itself doesn't treat that as a run failure, and
    // Allure reports it as passed. Label it distinctly here too instead of
    // a bare "FAILED", which would be indistinguishable from a real bug.
    const isKnownIssue = result.status === 'failed' && test.expectedStatus === 'failed';

    const entry: TestEntry = {
      testTitle: test.titlePath().slice(1).join(' > '),
      status: isKnownIssue ? 'known-issue' : result.status,
      steps,
    };

    const list = this.fileMap.get(filePath) ?? [];
    list.push(entry);
    this.fileMap.set(filePath, list);
  }

  async onEnd(_result: FullResult): Promise<void> {
    const outDir = path.join(process.cwd(), 'reports', 'word-reports');
    fs.mkdirSync(outDir, { recursive: true });

    for (const [filePath, tests] of this.fileMap.entries()) {
      const baseName = path.basename(filePath, path.extname(filePath));
      const children: Paragraph[] = [
        new Paragraph({
          text: baseName,
          heading: HeadingLevel.TITLE,
        }),
      ];

      for (const t of tests) {
        const headingLabel = t.status === 'known-issue' ? 'KNOWN ISSUE (EXPECTED FAILURE)' : t.status.toUpperCase();
        const headingColor = t.status === 'known-issue' ? KNOWN_ISSUE_COLOR : undefined;

        children.push(
          new Paragraph({
            children: [
              new TextRun({ text: `${t.testTitle} — ` }),
              new TextRun({ text: headingLabel, color: headingColor }),
            ],
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 300, after: 150 },
          }),
        );

        for (const step of t.steps) {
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

          // De-emphasized technical detail (the raw locator) under the
          // friendly title above — kept for debugging, out of the way for a
          // non-technical reader skimming the bold line.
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

          if (step.screenshotPath) {
            try {
              const buffer = fs.readFileSync(step.screenshotPath);
              const dimensions = getPngDimensions(buffer);
              const scale = dimensions.width ? Math.min(1, MAX_IMAGE_WIDTH / dimensions.width) : 1;
              const width = Math.round((dimensions.width || MAX_IMAGE_WIDTH) * scale);
              const height = Math.round((dimensions.height || FALLBACK_HEIGHT) * scale);

              children.push(
                new Paragraph({
                  children: [
                    new ImageRun({
                      data: buffer,
                      transformation: { width, height },
                      type: 'png',
                    }),
                  ],
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 200 },
                }),
              );
            } catch (err) {
              console.error(`Failed to embed screenshot ${step.screenshotPath}:`, err);
            }
          }
        }
      }

      const doc = new Document({ sections: [{ children }] });
      const buffer = await Packer.toBuffer(doc);
      const outPath = path.join(outDir, `${baseName}.docx`);
      fs.writeFileSync(outPath, buffer);
      console.log(`📄 Word report generated: ${outPath}`);
    }

    fs.rmSync(STEP_BRIDGE_DIR, { recursive: true, force: true });
  }
}