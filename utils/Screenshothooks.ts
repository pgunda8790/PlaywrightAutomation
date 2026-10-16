/**
 * Import this once at the top of every spec file, alongside your normal
 * @playwright/test import:
 *
 *   import { test, expect } from '@playwright/test';
 *   import '../utils/Screenshothooks';
 *
 * This captures a screenshot after:
 *   - every test.step() block (pass or fail)
 *   - every Locator action (click, fill, check, …) — target element centered
 *     in the viewport first, via scrollIntoView({block:'center'})
 *   - every raw Locator state check (isVisible, isChecked, waitFor, …) — even
 *     when not wrapped in expect() — same centering
 *   - every expect(locator).toXxx() assertion (toBeVisible, toHaveText, …),
 *     via Locator's internal _expect(), the single method all of those
 *     matchers funnel through — same centering (skipped for .not.* checks,
 *     since there's nothing to center on when asserting absence)
 *
 * and records each capture's label + status + error (if failed) for the Word
 * report. No other change is needed in your test files — keep writing
 * test.step('Some Label', async () => { ... }) and plain locator calls
 * exactly as you do now.
 *
 * Console output (console.log/warn/error) emitted between captures is
 * buffered and attached to whichever capture comes next — this is what makes
 * purely-backend steps (a SOQL check with no UI change, so the screenshot
 * looks identical to the previous one) still show something meaningful in
 * the report.
 *
 * Per-capture screenshots/metadata are written to a private bridge folder
 * (STEP_BRIDGE_DIR, see wordReportBuilder.ts) rather than via
 * testInfo.attach() — that keeps Allure's attachment list limited to
 * Playwright's own single final/failure "screenshot" (from the
 * `screenshot: 'on'` config option) instead of one entry per capture.
 * WordreportReporter reads that bridge folder to build the combined
 * per-spec-file doc after the run.
 *
 * At the end of each test, a single Word doc summarizing that test's steps
 * (with screenshots) is written to reports/word-reports/ and attached via
 * testInfo.attach(), which allure-playwright automatically surfaces as a
 * downloadable attachment on that test's page in the Allure report.
 *
 * Three Playwright constraints shaped this design (all verified directly):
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
 *      recreated on every reload and orphaned from the patches installed
 *      below, which are only ever applied once. So the shared state is
 *      pinned onto the `test` object itself, which is a true singleton that
 *      survives every reload.
 *
 * The Locator prototype patch is captured from a real Locator instance
 * (Object.getPrototypeOf(page.locator(...))) rather than importing an
 * internal playwright-core module path — those internals are bundled and
 * unexported, so going through a live instance is the only stable way to
 * reach the shared prototype across Playwright versions.
 */
import { test } from '@playwright/test';
import type { TestInfo, Page, Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { buildWordReportBuffer, STEP_BRIDGE_DIR } from './wordReportBuilder';
import type { StepRecord } from './wordReportBuilder';

const STEP_PATCH_MARKER = '__wordReportStepPatched';
const LOCATOR_PATCH_MARKER = '__wordReportLocatorPatched';
const CONSOLE_PATCH_MARKER = '__wordReportConsolePatched';
const PAGE_STORE_KEY = '__wordReportPageStore';
const COUNTER_STORE_KEY = '__wordReportCounterStore';
const STEPS_STORE_KEY = '__wordReportStepsStore';
const CONSOLE_STORE_KEY = '__wordReportConsoleStore';

const testAny = test as unknown as {
  step: typeof test.step;
  [STEP_PATCH_MARKER]?: boolean;
  [LOCATOR_PATCH_MARKER]?: boolean;
  [CONSOLE_PATCH_MARKER]?: boolean;
  [PAGE_STORE_KEY]?: WeakMap<TestInfo, Page>;
  [COUNTER_STORE_KEY]?: WeakMap<TestInfo, number>;
  [STEPS_STORE_KEY]?: WeakMap<TestInfo, StepRecord[]>;
  [CONSOLE_STORE_KEY]?: WeakMap<TestInfo, string[]>;
};

if (!testAny[PAGE_STORE_KEY]) testAny[PAGE_STORE_KEY] = new WeakMap();
if (!testAny[COUNTER_STORE_KEY]) testAny[COUNTER_STORE_KEY] = new WeakMap();
if (!testAny[STEPS_STORE_KEY]) testAny[STEPS_STORE_KEY] = new WeakMap();
if (!testAny[CONSOLE_STORE_KEY]) testAny[CONSOLE_STORE_KEY] = new WeakMap();
const pageStore = testAny[PAGE_STORE_KEY]!;
const stepCounterStore = testAny[COUNTER_STORE_KEY]!;
const stepsStore = testAny[STEPS_STORE_KEY]!;
const consoleStore = testAny[CONSOLE_STORE_KEY]!;

function sanitize(input: string): string {
  return input.replace(/[^a-z0-9-_]/gi, '_').slice(0, 60);
}

// Strips ANSI color codes (Playwright's own expect() failure messages are
// colorized by default — e.g. "\x1B[2mexpect(\x1B[22m\x1B[31mreceived...")
// and any other XML 1.0-illegal control characters. Both would otherwise get
// embedded verbatim in document.xml and corrupt the .docx beyond what Word
// will open ("Word experienced an error trying to open the file").
function sanitizeForReport(text: string): string {
  return text
    .replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function errorMessageOf(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return sanitizeForReport(message);
}

function currentTestInfo(): TestInfo | undefined {
  try {
    return test.info();
  } catch {
    return undefined; // no test currently running on this worker (e.g. module load time)
  }
}

function nextStepIndex(testInfo: TestInfo): number {
  const current = stepCounterStore.get(testInfo) ?? 0;
  const next = current + 1;
  stepCounterStore.set(testInfo, next);
  return next;
}

// Pulls whatever console output has accumulated since the last capture and
// clears the buffer, so each capture only carries the logs that happened
// during its own slice of the test.
function drainConsoleLogs(testInfo: TestInfo): string[] {
  const logs = consoleStore.get(testInfo) ?? [];
  if (logs.length) consoleStore.set(testInfo, []);
  return logs;
}

// Forces the element to the center of the viewport before a screenshot,
// rather than relying on scrollIntoViewIfNeeded() — which only scrolls when
// Playwright thinks the element isn't "visible" at all, and even then may
// only nudge it to the nearest edge rather than centering it. A plain
// scrollIntoView({block:'center'}) is a standard, well-supported DOM API
// (Chromium/Firefox/WebKit), so this is reliable regardless of where the
// element already sits in the viewport. Best-effort: a locator that can't be
// scrolled to (detached, zero-size, genuinely hidden) just gets
// screenshotted wherever the page already is — never fails the capture.
async function centerElementForScreenshot(locator: Locator): Promise<void> {
  try {
    await locator.evaluate(
      el => el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior }),
      undefined,
      { timeout: 1500 },
    );
  } catch {
    // ignored — see comment above
  }
}

async function captureStepScreenshot(
  title: string,
  status: 'passed' | 'failed',
  errorMessage?: string,
  locator?: Locator,
  detail?: string,
): Promise<void> {
  const testInfo = currentTestInfo();
  if (!testInfo) return;
  const page = pageStore.get(testInfo);
  if (!page || page.isClosed()) return;

  const cleanTitle = sanitizeForReport(title);
  const cleanError = errorMessage !== undefined ? sanitizeForReport(errorMessage) : undefined;
  const cleanDetail = detail !== undefined ? sanitizeForReport(detail) : undefined;

  const stepIndex = nextStepIndex(testInfo);
  const base = `step-${String(stepIndex).padStart(3, '0')}-${sanitize(cleanTitle)}`;
  const testDir = path.join(STEP_BRIDGE_DIR, `${testInfo.testId}-${testInfo.retry}`);

  if (locator) await centerElementForScreenshot(locator);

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

  const consoleLogs = drainConsoleLogs(testInfo);

  const metadata = {
    action: cleanTitle,
    detail: cleanDetail ?? null,
    status,
    url: page.url(),
    error: cleanError ?? null,
    consoleLogs,
    timestamp: new Date().toISOString(),
  };

  fs.mkdirSync(testDir, { recursive: true });
  fs.writeFileSync(path.join(testDir, `${base}.meta.json`), JSON.stringify(metadata));

  const steps = stepsStore.get(testInfo) ?? [];
  steps.push({
    index: stepIndex,
    action: cleanTitle,
    detail: cleanDetail,
    status,
    error: cleanError ?? null,
    screenshot: screenshotBuffer,
    consoleLogs,
  });
  stepsStore.set(testInfo, steps);
}

// Raw selector string for a Locator, reusing the same toString() Playwright
// itself uses in its own assertion error messages (e.g. `locator('button')`).
// Kept as a de-emphasized "technical detail" line under the friendly label
// below — useful for debugging a failure without being the headline text.
function describeLocator(locator: unknown): string {
  try {
    return String(locator);
  } catch {
    return 'element';
  }
}

// Human-readable label pulled from the actual rendered element — its
// accessible name / visible text / placeholder / value / name attribute,
// in that order — rather than from the selector syntax. This is what makes
// a report readable by a non-technical reader ("Clicked 'Register'" instead
// of a raw XPath). Falls back to the tag name if nothing textual is found
// (e.g. an icon-only button), and to 'element' if the locator can't be
// evaluated at all (detached, zero matches, timed out).
async function describeElement(locator: Locator): Promise<string> {
  try {
    const text = await locator.evaluate(
      el => {
        const e = el as HTMLElement;
        const aria = e.getAttribute?.('aria-label');
        if (aria && aria.trim()) return aria.trim();
        const content = (e.textContent || '').replace(/\s+/g, ' ').trim();
        if (content) return content;
        const placeholder = (e as HTMLInputElement).placeholder;
        if (placeholder && placeholder.trim()) return placeholder.trim();
        const value = (e as HTMLInputElement).value;
        if (value !== undefined && String(value).trim()) return String(value).trim();
        const name = e.getAttribute?.('name');
        if (name && name.trim()) return name.trim();
        const title = e.getAttribute?.('title');
        if (title && title.trim()) return title.trim();
        return e.tagName ? e.tagName.toLowerCase() : 'element';
      },
      undefined,
      { timeout: 1500 },
    );
    return String(text).slice(0, 60);
  } catch {
    return 'element';
  }
}

// Plain-English verb for each patched action, used as "<verb> '<element>'"
// (e.g. "Clicked 'Register'") instead of the raw method name.
const ACTION_VERBS: Record<string, string> = {
  click: 'Clicked',
  dblclick: 'Double-clicked',
  fill: 'Filled in',
  check: 'Checked',
  uncheck: 'Unchecked',
  selectOption: 'Selected an option in',
  press: 'Pressed a key on',
  tap: 'Tapped',
  setInputFiles: 'Uploaded a file to',
  selectText: 'Selected text in',
  hover: 'Hovered over',
};

// Same idea for the raw state-check methods.
const CHECK_VERBS: Record<string, string> = {
  isVisible: 'Checked visibility of',
  isChecked: 'Checked the checked-state of',
  isEnabled: 'Checked the enabled-state of',
  isDisabled: 'Checked the disabled-state of',
  isEditable: 'Checked the editable-state of',
  waitFor: 'Waited for',
};

// Plain-English phrase for the common expect() matcher expressions Locator's
// _expect() is called with (see the patch below) — falls back to a generic
// de-dotted version of the expression for anything not listed.
const EXPECT_PHRASES: Record<string, string> = {
  'to.be.visible': 'is visible',
  'to.be.hidden': 'is hidden',
  'to.be.attached': 'is attached',
  'to.be.detached': 'is detached',
  'to.be.checked': 'is checked',
  'to.be.disabled': 'is disabled',
  'to.be.enabled': 'is enabled',
  'to.be.editable': 'is editable',
  'to.be.readonly': 'is read-only',
  'to.be.empty': 'is empty',
  'to.be.focused': 'is focused',
  'to.have.text': 'has the expected text',
  'to.have.text.array': 'has the expected text',
  'to.contain.text': 'contains the expected text',
  'to.contain.text.array': 'contains the expected text',
  'to.have.value': 'has the expected value',
  'to.have.values': 'has the expected values',
  'to.have.attribute': 'has the expected attribute',
  'to.have.attribute.value': 'has the expected attribute value',
  'to.have.class': 'has the expected class',
  'to.have.class.array': 'has the expected class',
  'to.contain.class': 'contains the expected class',
  'to.contain.class.array': 'contains the expected class',
  'to.have.count': 'has the expected count',
  'to.have.css': 'has the expected style',
  'to.have.id': 'has the expected id',
  'to.have.role': 'has the expected role',
  'to.have.accessible.name': 'has the expected accessible name',
  'to.have.accessible.description': 'has the expected accessible description',
  'to.have.accessible.error.message': 'has the expected accessible error message',
  'to.have.property': 'has the expected property',
  'to.have.in.viewport': 'is in the viewport',
};

function humanizeExpectExpression(expression: string): string {
  return EXPECT_PHRASES[expression] ?? expression.replace(/^to\./, '').replace(/\./g, ' ');
}

// Naive negation so ".not.toBeVisible()" reads as "is not visible" rather
// than the grammatically-off "NOT is visible".
function negatePhrase(phrase: string): string {
  if (phrase.startsWith('is ')) return `is not ${phrase.slice(3)}`;
  if (phrase.startsWith('has ')) return `does not have ${phrase.slice(4)}`;
  if (phrase.startsWith('contains ')) return `does not contain ${phrase.slice(9)}`;
  return `NOT ${phrase}`;
}

// Capture this test's page fixture so the step patch below (installed once,
// shared across all tests) can look it up per-test via test.info(), and
// install the one-time Locator/console patches.
test.beforeEach(async ({ page }, testInfo) => {
  pageStore.set(testInfo, page);
  patchLocatorMethodsOnce(page);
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

// Patch console.log/warn/error exactly once for the whole run, buffering
// output per-test so it can be attached to whichever capture comes next.
// The original console methods still run — this only adds bookkeeping on
// top, terminal/CI output is unaffected.
if (!testAny[CONSOLE_PATCH_MARKER]) {
  testAny[CONSOLE_PATCH_MARKER] = true;

  const wrap = (level: string, original: (...args: unknown[]) => void) => {
    return (...args: unknown[]) => {
      const testInfo = currentTestInfo();
      if (testInfo) {
        const line = sanitizeForReport(`[${level}] ${args.map(a => (a instanceof Error ? a.message : String(a))).join(' ')}`);
        const buf = consoleStore.get(testInfo) ?? [];
        buf.push(line);
        consoleStore.set(testInfo, buf);
      }
      original(...args);
    };
  };

  console.log = wrap('log', console.log.bind(console));
  console.warn = wrap('warn', console.warn.bind(console));
  console.error = wrap('error', console.error.bind(console));
}

// Actions that change the page — captured after they run. Playwright's own
// actionability checks scroll the target into view as part of performing the
// action, but only enough to make it interactable (often edge-aligned, not
// centered), so the capture below re-centers it before screenshotting.
const ACTION_METHODS = ['click', 'dblclick', 'fill', 'check', 'uncheck', 'selectOption', 'press', 'tap', 'setInputFiles', 'selectText', 'hover'];

// Raw state checks that, unlike expect() matchers, do NOT auto-scroll or
// auto-wait — these are the "visibility check without any expect" case.
const CHECK_METHODS = ['isVisible', 'isChecked', 'isEnabled', 'isDisabled', 'isEditable', 'waitFor'];

// Patches the shared Locator prototype exactly once per worker process.
// Reached via a live instance (Object.getPrototypeOf(page.locator(...)))
// rather than an internal module import — see file header comment.
function patchLocatorMethodsOnce(page: Page): void {
  if (testAny[LOCATOR_PATCH_MARKER]) return;
  testAny[LOCATOR_PATCH_MARKER] = true;

  const proto = Object.getPrototypeOf(page.locator('body')) as Record<string, (...a: unknown[]) => Promise<unknown>>;

  for (const method of ACTION_METHODS) {
    const original = proto[method];
    if (typeof original !== 'function') continue;

    proto[method] = async function (this: Locator, ...args: unknown[]) {
      // Describe BEFORE the action runs — a click can navigate away or
      // remove the element, and describeElement's own evaluate() would then
      // fail (harmlessly falling back to 'element', but losing the real
      // label). The element is guaranteed present right now.
      const friendly = await describeElement(this);
      const label = `${ACTION_VERBS[method] ?? method} '${friendly}'`;
      const detail = describeLocator(this);
      try {
        const result = await original.apply(this, args);
        await captureStepScreenshot(label, 'passed', undefined, this, detail);
        return result;
      } catch (err) {
        await captureStepScreenshot(label, 'failed', errorMessageOf(err), this, detail);
        throw err;
      }
    };
  }

  for (const method of CHECK_METHODS) {
    const original = proto[method];
    if (typeof original !== 'function') continue;

    proto[method] = async function (this: Locator, ...args: unknown[]) {
      const friendly = await describeElement(this);
      const label = `${CHECK_VERBS[method] ?? method} '${friendly}'`;
      const detail = describeLocator(this);
      try {
        const result = await original.apply(this, args);
        const status = typeof result === 'boolean' ? (result ? 'passed' : 'failed') : 'passed';
        await captureStepScreenshot(label, status, undefined, this, detail);
        return result;
      } catch (err) {
        await captureStepScreenshot(label, 'failed', errorMessageOf(err), this, detail);
        throw err;
      }
    };
  }

  // Every expect(locator).toXxx() matcher (toBeVisible, toHaveText,
  // toBeChecked, …) funnels through this one private method — confirmed
  // directly in node_modules/playwright/lib/matchers/expect.js. Patching it
  // here covers all of them without reimplementing each matcher's own
  // polling/retry logic.
  const originalExpect = proto._expect;
  if (typeof originalExpect === 'function') {
    proto._expect = async function (
      this: Locator,
      expressionArg: unknown,
      optionsArg: unknown,
    ) {
      const expression = expressionArg as string;
      const options = optionsArg as { isNot?: boolean; [k: string]: unknown };
      const friendly = await describeElement(this);
      const phrase = humanizeExpectExpression(expression);
      const label = `Verified '${friendly}' ${options?.isNot ? negatePhrase(phrase) : phrase}`;
      const detail = describeLocator(this);

      // Center on the element for positive checks only. Skipped for
      // negative checks ("must NOT be visible/checked/…") — there's nothing
      // meaningful to center on, and it would just add a timeout's worth of
      // delay to every such check across the suite. The friendly label
      // above is still resolved either way.
      const centerTarget = options?.isNot ? undefined : this;

      try {
        const result = await originalExpect.call(this, expression, options);
        const matches = (result as { matches?: boolean })?.matches;
        const passed = options?.isNot ? !matches : Boolean(matches);
        await captureStepScreenshot(label, passed ? 'passed' : 'failed', undefined, centerTarget, detail);
        return result;
      } catch (err) {
        await captureStepScreenshot(label, 'failed', errorMessageOf(err), centerTarget, detail);
        throw err;
      }
    };
  }
}

declare const require: { cache: Record<string, unknown>; resolve: (id: string) => string };
declare const module: { id: string };
try {
  delete require.cache[require.resolve(module.id)];
} catch {
  // No-op if the runtime doesn't expose require.cache (e.g. pure ESM setups).
}
