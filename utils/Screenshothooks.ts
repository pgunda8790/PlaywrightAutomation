/**
 * Import this once at the top of every spec file, alongside your normal
 * @playwright/test import:
 *
 *   import { test, expect } from '@playwright/test';
 *   import '../utils/Screenshothooks';
 *
 * This captures a screenshot after every test.step() block (pass or fail)
 * and records the step's title + status + error (if failed) for the Word
 * report. No other change is needed in your test files — keep writing
 * test.step('Some Label', async () => { ... }) exactly as you do now.
 *
 * Per-step screenshots/metadata are written to a private bridge folder
 * (STEP_BRIDGE_DIR, see wordReportBuilder.ts) rather than via
 * testInfo.attach() — that keeps Allure's attachment list limited to
 * Playwright's own single final/failure "screenshot" (from the
 * `screenshot: 'on'` config option) instead of one entry per step.
 * WordreportReporter reads that bridge folder to build the combined
 * per-spec-file doc after the run.
 *
 * At the end of each test, a single Word doc summarizing that test's steps
 * (with screenshots) is written to reports/word-reports/ and attached via
 * testInfo.attach(), which allure-playwright automatically surfaces as a
 * downloadable attachment on that test's page in the Allure report.
 *
 * Two Playwright constraints shaped this design (both verified directly):
 *   1. test.beforeEach() cannot be registered from a file imported by
 *      playwright.config.ts — Playwright throws "did not expect
 *      test.beforeEach() to be called here". It must run while the actual
 *      spec file is loading, which is why this needs a per-file import
 *      rather than being fully global.
 *   2. Node caches modules, so without extra handling, only the *first*
 *      spec file that imports this file would get its beforeEach
 *      registered. We evict this module from the require cache after each
 *      load so every spec file gets its own registration.
 *   3. Because of that eviction/reload, anything declared as a plain
 *      top-level `const` in this file (like our WeakMap stores) would be
 *      recreated on every reload and orphaned from the test.step patch,
 *      which is only ever installed once. So the shared state is pinned
 *      onto the `test` object itself, which is a true singleton that
 *      survives every reload.
 */
import { test } from '@playwright/test';
import type { TestInfo, Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { buildWordReportBuffer, STEP_BRIDGE_DIR } from './wordReportBuilder';
import type { StepRecord } from './wordReportBuilder';

const STEP_PATCH_MARKER = '__wordReportStepPatched';
const PAGE_STORE_KEY = '__wordReportPageStore';
const COUNTER_STORE_KEY = '__wordReportCounterStore';
const STEPS_STORE_KEY = '__wordReportStepsStore';

const testAny = test as unknown as {
  step: typeof test.step;
  [STEP_PATCH_MARKER]?: boolean;
  [PAGE_STORE_KEY]?: WeakMap<TestInfo, Page>;
  [COUNTER_STORE_KEY]?: WeakMap<TestInfo, number>;
  [STEPS_STORE_KEY]?: WeakMap<TestInfo, StepRecord[]>;
};

if (!testAny[PAGE_STORE_KEY]) testAny[PAGE_STORE_KEY] = new WeakMap();
if (!testAny[COUNTER_STORE_KEY]) testAny[COUNTER_STORE_KEY] = new WeakMap();
if (!testAny[STEPS_STORE_KEY]) testAny[STEPS_STORE_KEY] = new WeakMap();
const pageStore = testAny[PAGE_STORE_KEY]!;
const stepCounterStore = testAny[COUNTER_STORE_KEY]!;
const stepsStore = testAny[STEPS_STORE_KEY]!;

function sanitize(input: string): string {
  return input.replace(/[^a-z0-9-_]/gi, '_').slice(0, 60);
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function nextStepIndex(testInfo: TestInfo): number {
  const current = stepCounterStore.get(testInfo) ?? 0;
  const next = current + 1;
  stepCounterStore.set(testInfo, next);
  return next;
}

async function captureStepScreenshot(
  title: string,
  status: 'passed' | 'failed',
  errorMessage?: string,
): Promise<void> {
  const testInfo = test.info();
  const page = pageStore.get(testInfo);
  if (!page || page.isClosed()) return;

  const stepIndex = nextStepIndex(testInfo);
  const base = `step-${String(stepIndex).padStart(3, '0')}-${sanitize(title)}`;
  const testDir = path.join(STEP_BRIDGE_DIR, `${testInfo.testId}-${testInfo.retry}`);

  let screenshotBuffer: Buffer | undefined;
  try {
    // Capped so a busy/mid-render page (e.g. Salesforce Lightning) can never
    // silently stall the whole run up to the test timeout with no feedback.
    screenshotBuffer = await page.screenshot({ timeout: 15000 });
    fs.mkdirSync(testDir, { recursive: true });
    fs.writeFileSync(path.join(testDir, `${base}.png`), screenshotBuffer);
  } catch (err) {
    console.warn(`Step screenshot failed for "${title}": ${errorMessageOf(err)}`);
  }

  const metadata = {
    action: title,
    status,
    url: page.url(),
    error: errorMessage ?? null,
    timestamp: new Date().toISOString(),
  };

  fs.mkdirSync(testDir, { recursive: true });
  fs.writeFileSync(path.join(testDir, `${base}.meta.json`), JSON.stringify(metadata));

  const steps = stepsStore.get(testInfo) ?? [];
  steps.push({
    index: stepIndex,
    action: title,
    status,
    error: errorMessage ?? null,
    screenshot: screenshotBuffer,
  });
  stepsStore.set(testInfo, steps);
}

// Capture this test's page fixture so the step patch below (installed once,
// shared across all tests) can look it up per-test via test.info().
test.beforeEach(async ({ page }, testInfo) => {
  pageStore.set(testInfo, page);
});

// Build this test's Word doc and attach it — allure-playwright picks up
// testInfo.attach() calls made during the test and surfaces them as a
// downloadable attachment on that test's page in the Allure report.
test.afterEach(async ({}, testInfo) => {
  const steps = stepsStore.get(testInfo);
  if (!steps || steps.length === 0) return;

  const outDir = path.join(process.cwd(), 'reports', 'word-reports');
  fs.mkdirSync(outDir, { recursive: true });

  const retrySuffix = testInfo.retry ? `-retry${testInfo.retry}` : '';
  const fileName = `${sanitize(testInfo.titlePath.join('_'))}${retrySuffix}.docx`;
  const outPath = path.join(outDir, fileName);

  const buffer = await buildWordReportBuffer(testInfo.title, testInfo.status ?? 'unknown', steps);
  fs.writeFileSync(outPath, buffer);

  // Attach the buffer directly rather than via `path`. A path-based attach
  // makes Playwright copy outPath into test-results/.../attachments/, then
  // makes allure-playwright copy that copy again into allure-results — two
  // hops where the intermediate file can vanish (AV scanning fresh .docx
  // files, OneDrive sync, etc.) before the second copy runs, causing
  // sporadic ENOENT crashes in AllureReporter.onTestEnd. Passing `body`
  // skips the first hop entirely.
  await testInfo.attach('Word Report', {
    body: buffer,
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
});

// Patch test.step exactly once for the whole run. Guarded on the `test`
// object itself (not a local variable) so repeated module reloads across
// spec files don't wrap it multiple times.
if (!testAny[STEP_PATCH_MARKER]) {
  const originalStep = test.step.bind(test);
  testAny.step = (async (title: string, body: () => Promise<unknown>, options?: unknown) => {
    try {
      const result = await originalStep(title, body, options as never);
      await captureStepScreenshot(title, 'passed');
      return result;
    } catch (err) {
      await captureStepScreenshot(title, 'failed', errorMessageOf(err));
      throw err;
    }
  }) as typeof test.step;
  testAny[STEP_PATCH_MARKER] = true;
}

declare const require: { cache: Record<string, unknown>; resolve: (id: string) => string };
declare const module: { id: string };
try {
  delete require.cache[require.resolve(module.id)];
} catch {
  // No-op if the runtime doesn't expose require.cache (e.g. pure ESM setups).
}