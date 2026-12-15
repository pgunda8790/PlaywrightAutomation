const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const spawn = require('cross-spawn');
const express = require('express');

const ROOT = path.resolve(__dirname, '..');
const TESTS_DIR = path.join(ROOT, 'tests');
const ENV_CONFIG_PATH = path.join(ROOT, 'config', 'environments.json');
const REPORTS_DIR = path.join(ROOT, 'reports');
const ALLURE_RESULTS_DIR = path.join(REPORTS_DIR, 'allure-results');
const LATEST_REPORT_DIR = path.join(REPORTS_DIR, 'allure-report');

const PROJECTS = ['chromium', 'firefox', 'webkit'];
const PORT = process.env.DASHBOARD_PORT || 5175;

// A run selection resolving to more tests than this needs an explicit
// confirmation (both in /api/run and the live preview the UI shows before
// that) - guards against someone kicking off an hours-long run because a
// data sheet still has old execute=yes rows left on from a prior session.
const CONFIRM_THRESHOLD = 15;

// These three spec files each create their own independent Case (no shared
// record, no ordering dependency between combinations - see their own
// `mode: 'parallel'` describe blocks), so they're safe to spread across
// workers. Still capped well under this org's already-confirmed concurrency
// ceiling for this suite (8 workers caused ~40% failures from tab collisions
// against the one shared Salesforce login every worker uses; 5 was found
// safe) - 4 is a deliberately conservative choice under that, for a run
// triggered from the dashboard rather than a deliberate CI/batch script.
// Only applied when the whole selection is exclusively these three files -
// mixed in with anything else (e.g. Case_ChangeOwner.spec.ts, which edits a
// single already-created record rather than creating its own) runs at the
// config's normal default (1 worker) instead, since those specs weren't
// tuned for or tested under this concurrency.
const CASE_CREATION_PARALLEL_FILES = new Set([
  'tests/Case Management/Regression/caseCreation_Admissions.spec.ts',
  'tests/Case Management/Regression/caseCreation_FinancialAid.spec.ts',
  'tests/Case Management/Regression/caseCreation_StudentServices.spec.ts',
]);
const CASE_CREATION_WORKERS = 4;

// The Recruitment Manager "Data Entry Form" wizard this whole Ugrad suite
// drives is only reachable in apstage today — sptest/ueptest land on a
// different app (Events/Planner) with no Recruitment Manager, confirmed
// live (see data/ugrad_test_data.xlsx's Notes tab). A selection of only
// Ugrad files is restricted to apstage; mixed-in selections (e.g. alongside
// a Summit file) aren't, since those other suites run fine elsewhere.
const UGRAD_ONLY_ENV = 'apstage';
function isUgradOnlySelection(resolvedFiles) {
  return resolvedFiles.length > 0 && resolvedFiles.every(f => f.startsWith('tests/ugrad/'));
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/reports', express.static(REPORTS_DIR));

// ---- in-memory run state (single global run at a time — this suite shares
// Salesforce session state and has scenario-ordering dependencies, so
// concurrent runs are not safe) ----
let runState = { status: 'idle' };
let history = [];
let currentChild = null;
let stopRequested = false;
const sseClients = new Set();

// Auto-shutdown once every dashboard tab is closed, so the server doesn't
// linger forever. Grace period survives a page refresh; re-checks itself
// instead of killing the server mid test-run.
const SHUTDOWN_GRACE_MS = 60_000;
let shutdownTimer = null;

function scheduleShutdownIfIdle() {
  if (shutdownTimer) clearTimeout(shutdownTimer);
  if (sseClients.size > 0) return;
  shutdownTimer = setTimeout(() => {
    if (sseClients.size > 0) return;
    if (runState.status === 'running' || runState.status === 'generating-report') {
      scheduleShutdownIfIdle();
      return;
    }
    console.log('No dashboard tabs open — shutting down.');
    process.exit(0);
  }, SHUTDOWN_GRACE_MS);
}

function killProcessTree(pid) {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/t', '/f']).on('close', resolve);
    } else {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already exited
      }
      resolve();
    }
  });
}

// Best-effort graceful request, tried before the hard kill above. Node's
// child.kill() offers no real signal delivery on Windows (SIGINT/SIGTERM
// both just force-terminate immediately there), so this is the only lever
// available: a non-forceful `taskkill` asks the process (and its child tree)
// to close itself rather than being torn down mid-call, giving Playwright's
// own SIGINT handling a chance to finish the current test's afterAll (which
// is what actually parks the event back to Draft) before exiting. It often
// simply fails for a plain console process with no window to close — that's
// fine, the caller falls back to killProcessTree either way. This is NOT the
// safety net that guarantees Draft — see draftAllSummitEvents in server.js
// and draftAllKnownSummitEvents in summitEventSetupHelper.ts for that.
function requestGracefulStop(pid) {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/t']).on('close', () => resolve());
    } else {
      try {
        process.kill(pid, 'SIGINT');
      } catch {
        // already exited
      }
      resolve();
    }
  });
}

const GRACEFUL_STOP_GRACE_MS = 15_000;

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function buildTree(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const children = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const node = buildTree(full);
      if (node.children.length > 0) {
        children.push({ type: 'dir', name: entry.name, path: toPosix(path.relative(ROOT, full)), children: node.children });
      }
    } else if (entry.isFile() && entry.name.endsWith('.spec.ts')) {
      children.push({ type: 'file', name: entry.name, path: toPosix(path.relative(ROOT, full)) });
    }
  }
  return { children };
}

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) res.write(payload);
}

function publicStatus() {
  const { logs, stepsByKey, stepOrder, ...rest } = runState;
  const steps = stepOrder ? stepOrder.map((k) => stepsByKey[k]) : undefined;
  return { ...rest, steps };
}

function appendLog(line) {
  if (runState.status === 'running' || runState.status === 'generating-report') {
    runState.logs.push(line);
  }
  broadcast('log', line);
}

// ---- Parses Playwright's plain (non-TTY) "list" reporter output so the UI
// can show a friendly pass/fail checklist instead of raw CLI text. No custom
// reporter needed — this is just text parsing of stdout. This is a live,
// best-effort preview only: Playwright prints "ok"/"x" marks or the unicode
// ✓/✘ marks depending on the parent terminal (TERM_PROGRAM/WT_SESSION, which
// this dashboard's spawned child inherits), and can otherwise vary in ways
// this regex won't anticipate — so the final tallies for a finished run are
// reconciled against the Allure results below, not trusted from this alone. ----
const RUNNING_RE = /^Running (\d+) tests? using \d+ worker/;
const STEP_RE = /^\s*(ok|x|-|✓|✘)\s+\d+\s+\[([^\]]+)\]\s+›\s+(.+?):(\d+):(\d+)\s+›\s+(.+?)\s+\(([\d.]+m?s)\)\s*$/u;

function parseDurationMs(s) {
  if (s.endsWith('ms')) return parseFloat(s);
  if (s.endsWith('s')) return parseFloat(s) * 1000;
  return null;
}

function handleOutputLine(line) {
  if (!runState.stepsByKey) return;

  const runningMatch = line.match(RUNNING_RE);
  if (runningMatch) {
    runState.totalTests = parseInt(runningMatch[1], 10);
    broadcast('status', publicStatus());
    return;
  }

  const stepMatch = line.match(STEP_RE);
  if (stepMatch) {
    const [, symbol, project, file, lineNo, colNo, rawTitle, durationStr] = stepMatch;
    const retryMatch = rawTitle.match(/^(.*?)\s+\(retry #(\d+)\)$/);
    const title = retryMatch ? retryMatch[1] : rawTitle;
    const attempt = retryMatch ? parseInt(retryMatch[2], 10) + 1 : 1;
    const status = symbol === '-' ? 'skipped' : (symbol === 'ok' || symbol === '✓') ? 'passed' : 'failed';
    const key = `${project}::${file}:${lineNo}:${colNo}`;
    if (!(key in runState.stepsByKey)) runState.stepOrder.push(key);
    runState.stepsByKey[key] = { key, project, file: toPosix(file), title, status, attempt, durationMs: parseDurationMs(durationStr) };
    broadcast('status', publicStatus());
  }
}

function makeLineFeeder(onLine) {
  let buffer = '';
  const feed = (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) onLine(line);
  };
  feed.flush = () => {
    if (buffer) onLine(buffer);
    buffer = '';
  };
  return feed;
}

app.get('/api/tests', (req, res) => {
  res.json(buildTree(TESTS_DIR).children);
});

app.get('/api/environments', async (req, res) => {
  const raw = await fsp.readFile(ENV_CONFIG_PATH, 'utf8');
  res.json(Object.keys(JSON.parse(raw)));
});

app.get('/api/projects', (req, res) => {
  res.json(PROJECTS);
});

app.get('/api/status', (req, res) => {
  res.json(publicStatus());
});

app.get('/api/history', (req, res) => {
  res.json(history);
});

app.post('/api/preview', async (req, res) => {
  const { files, project, env } = req.body || {};
  if (!Array.isArray(files) || files.length === 0) {
    return res.status(400).json({ error: 'files must be a non-empty array' });
  }

  const resolved = [];
  for (const f of files) {
    const full = resolveTestFile(f);
    if (!full) return res.status(400).json({ error: `Invalid test path: ${f}` });
    resolved.push(toPosix(path.relative(ROOT, full)));
  }

  try {
    const count = await countSelectionTests(resolved, project, env);
    const avgMs = estimateAvgDurationMs();
    res.json({
      count,
      confirmThreshold: CONFIRM_THRESHOLD,
      estimatedTotalMs: avgMs != null ? Math.round(avgMs * count) : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/stop', async (req, res) => {
  if (runState.status !== 'running' || !currentChild) {
    return res.status(409).json({ error: 'No test run is currently in progress.' });
  }
  const child = currentChild;
  stopRequested = true;
  appendLog('--- Stop requested by user — asking the run to shut down gracefully ---');
  res.json({ stopping: true });

  // Respond immediately; the actual termination (graceful, then forceful if
  // needed) happens in the background. The eventual exit still flows through
  // the normal child.on('close', ...) handler in /api/run, which always runs
  // the Summit draft-everything safety net regardless of how this ends.
  let exited = false;
  child.once('exit', () => { exited = true; });
  await requestGracefulStop(child.pid);
  await new Promise((resolve) => setTimeout(resolve, GRACEFUL_STOP_GRACE_MS));
  if (!exited) {
    appendLog('--- Graceful shutdown did not finish in time — forcing termination ---');
    await killProcessTree(child.pid);
  }
});

app.get('/api/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write(`event: log\ndata: ${JSON.stringify((runState.logs || []).join('\n'))}\n\n`);
  res.write(`event: status\ndata: ${JSON.stringify(publicStatus())}\n\n`);
  sseClients.add(res);
  if (shutdownTimer) {
    clearTimeout(shutdownTimer);
    shutdownTimer = null;
  }
  req.on('close', () => {
    sseClients.delete(res);
    scheduleShutdownIfIdle();
  });
});

// Runs `playwright test --list` for a resolved selection (same files/project/env
// a real run would use) to find out how many tests it would actually execute,
// without touching Salesforce. dotenv (v17+) writes its own "injected env ..."
// tip lines to stdout ahead of the JSON reporter's single JSON blob - those
// lines start with "◇", so they're filtered out before parsing rather than
// assuming the JSON starts at the first "{" in the output (a stray "{" can
// show up inside dotenv's own tip text).
function countSelectionTests(resolvedFiles, project, env) {
  return new Promise((resolve, reject) => {
    const args = ['playwright', 'test', '--list', '--reporter=json', ...resolvedFiles];
    if (project) args.push('--project', project);
    const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const child = spawn(cmd, args, {
      cwd: ROOT,
      env: { ...process.env, TEST_ENV: env || 'ueptest' },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', () => {
      const jsonText = stdout.split(/\r?\n/).filter((l) => !l.trimStart().startsWith('◇')).join('\n');
      try {
        const data = JSON.parse(jsonText);
        const stats = data.stats || {};
        const count = (stats.expected || 0) + (stats.skipped || 0) + (stats.unexpected || 0) + (stats.flaky || 0);
        resolve(count);
      } catch (err) {
        reject(new Error(`Could not read back the test count (${err.message}).${stderr ? ` stderr: ${stderr.slice(0, 300)}` : ''}`));
      }
    });
  });
}

// Rough per-test duration estimate from this dashboard's own run history, so
// the preview can say "~X" instead of just a bare count. Deliberately coarse
// (one global average across whatever's in history) - good enough to flag
// "this is a multi-hour run", not meant to be a precise forecast.
function estimateAvgDurationMs() {
  const durations = [];
  for (const entry of history) {
    for (const step of entry.steps || []) {
      if (typeof step.durationMs === 'number' && step.status !== 'skipped') durations.push(step.durationMs);
    }
  }
  if (!durations.length) return null;
  return durations.reduce((a, b) => a + b, 0) / durations.length;
}

function resolveTestFile(relPath) {
  const full = path.resolve(ROOT, relPath);
  const rel = path.relative(TESTS_DIR, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    return null;
  }
  if (stat.isDirectory()) return full;
  if (stat.isFile() && full.endsWith('.spec.ts')) return full;
  return null;
}

async function preserveAllureHistory() {
  const prevHistory = path.join(LATEST_REPORT_DIR, 'history');
  const nextHistory = path.join(ALLURE_RESULTS_DIR, 'history');
  await fsp.rm(ALLURE_RESULTS_DIR, { recursive: true, force: true });
  await fsp.mkdir(ALLURE_RESULTS_DIR, { recursive: true });
  if (fs.existsSync(prevHistory)) {
    await fsp.cp(prevHistory, nextHistory, { recursive: true });
  }
}

// Safety net so Summit events never get left Active in the org after a run —
// whether the run finished with failures, or was stopped/crashed before the
// spec's own afterAll (which normally parks its event back to Draft) got a
// chance to run. Runs as its own tiny `playwright test` invocation (same
// pattern as any other spec) rather than duplicating the Salesforce calls
// here, so it reuses the exact same self-heal/env-gating logic. Best-effort:
// logged, never allowed to fail the overall run or block the report.
function draftAllSummitEvents(env) {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const args = ['playwright', 'test', 'scripts/adhoc/_draftAllSummitEvents.spec.ts', '--project=chromium'];
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, TEST_ENV: env || 'ueptest' } });
    const feed = makeLineFeeder(appendLog);
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (err) => {
      appendLog(`Could not run the Summit draft-everything safety net: ${err.message}`);
      resolve();
    });
    child.on('close', (code) => {
      feed.flush();
      if (code !== 0) appendLog(`Summit draft-everything safety net exited with code ${code} — check the log above for which event(s) failed.`);
      resolve();
    });
  });
}

function runAllureGenerate(outDir) {
  return new Promise((resolve, reject) => {
    const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const child = spawn(cmd, ['allure', 'generate', ALLURE_RESULTS_DIR, '--clean', '-o', outDir], { cwd: ROOT });
    const feed = makeLineFeeder(appendLog);
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', reject);
    child.on('close', (code) => {
      feed.flush();
      code === 0 ? resolve() : reject(new Error(`allure generate exited with code ${code}`));
    });
  });
}

// ---- Ground truth for a finished run's pass/fail counts and test names.
// Reads the same *-result.json files the Allure report itself is generated
// from (one per test attempt, written by the allure-playwright reporter as
// the run progresses), so the numbers shown in Recent Runs always match the
// report — unlike the stdout scrape above, which is a live-only preview.
// Retries share a historyId; only the last attempt per historyId counts
// toward the total, same as Allure's own summary widget. ----
function loadAllureRunResults(resultsDir) {
  let files;
  try {
    files = fs.readdirSync(resultsDir).filter((f) => f.endsWith('-result.json'));
  } catch {
    return null;
  }

  const byHistoryId = new Map();
  for (const f of files) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(path.join(resultsDir, f), 'utf8'));
    } catch {
      continue;
    }
    const key = data.historyId || data.fullName || f;
    if (!byHistoryId.has(key)) byHistoryId.set(key, []);
    byHistoryId.get(key).push(data);
  }

  const steps = [];
  for (const attempts of byHistoryId.values()) {
    attempts.sort((a, b) => (a.stop || 0) - (b.stop || 0));
    const last = attempts[attempts.length - 1];
    const project = (last.labels || []).find((l) => l.name === 'parentSuite')?.value || 'unknown';
    const fullName = last.fullName || last.name || '';
    const fileMatch = fullName.match(/^(.*):(\d+):(\d+)$/);
    const file = fileMatch ? toPosix(path.join('tests', fileMatch[1])) : toPosix(fullName);
    const status = last.status === 'passed' ? 'passed' : last.status === 'skipped' ? 'skipped' : 'failed';
    steps.push({
      key: `${project}::${fullName}`,
      project,
      file,
      title: last.name || '(unnamed test)',
      status,
      attempt: attempts.length,
      durationMs: (last.stop || 0) - (last.start || 0),
      start: last.start || 0,
    });
  }
  steps.sort((a, b) => a.start - b.start);
  return steps;
}

app.post('/api/run', async (req, res) => {
  if (runState.status === 'running' || runState.status === 'generating-report') {
    return res.status(409).json({ error: 'A run is already in progress. Wait for it to finish before starting another.' });
  }

  const { files, project, env, headed, confirmed } = req.body || {};
  if (!Array.isArray(files) || files.length === 0) {
    return res.status(400).json({ error: 'files must be a non-empty array' });
  }
  if (headed !== undefined && typeof headed !== 'boolean') {
    return res.status(400).json({ error: 'headed must be a boolean' });
  }

  const resolved = [];
  for (const f of files) {
    const full = resolveTestFile(f);
    if (!full) return res.status(400).json({ error: `Invalid test path: ${f}` });
    resolved.push(toPosix(path.relative(ROOT, full)));
  }

  const environments = JSON.parse(await fsp.readFile(ENV_CONFIG_PATH, 'utf8'));
  if (env && !environments[env]) {
    return res.status(400).json({ error: `Unknown environment: ${env}` });
  }
  if (project && !PROJECTS.includes(project)) {
    return res.status(400).json({ error: `Unknown project: ${project}` });
  }
  if (isUgradOnlySelection(resolved) && env && env !== UGRAD_ONLY_ENV) {
    return res.status(400).json({ error: `Ugrad scenarios only run against ${UGRAD_ONLY_ENV} today (sptest/ueptest don't have the Recruitment Manager app) — got env="${env}"` });
  }

  // Re-derive the count server-side rather than trusting whatever the UI's
  // last preview call showed - the data sheet's execute column (or the env
  // filter) could have changed between that preview and this click.
  let count;
  try {
    count = await countSelectionTests(resolved, project, env);
  } catch (err) {
    return res.status(500).json({ error: `Could not determine how many scenarios this selection would run: ${err.message}` });
  }
  if (count > CONFIRM_THRESHOLD && !confirmed) {
    const avgMs = estimateAvgDurationMs();
    return res.status(409).json({
      requiresConfirmation: true,
      count,
      confirmThreshold: CONFIRM_THRESHOLD,
      estimatedTotalMs: avgMs != null ? Math.round(avgMs * count) : null,
    });
  }

  const startedAt = new Date().toISOString().replace(/[:.]/g, '-');
  const isHeaded = headed !== false;
  stopRequested = false;
  runState = {
    status: 'running',
    files: resolved,
    project: project || 'all',
    env: env || 'ueptest',
    headed: isHeaded,
    startedAt,
    logs: [],
    totalTests: null,
    stepOrder: [],
    stepsByKey: {},
  };
  broadcast('status', publicStatus());

  // Reset the results dir (keeping prior history for Allure's trend graphs)
  // before the run writes fresh result files into it — must happen here, not
  // after the run, or it wipes the very results the reporter just wrote.
  await preserveAllureHistory();

  const args = ['playwright', 'test', ...resolved];
  if (project) args.push('--project', project);
  if (resolved.every(f => CASE_CREATION_PARALLEL_FILES.has(f))) {
    args.push('--workers', String(CASE_CREATION_WORKERS));
  }
  const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, TEST_ENV: env || 'ueptest', PW_HEADLESS: isHeaded ? 'false' : 'true' },
  });
  currentChild = child;

  // Separate buffer per stream: stdout and stderr are independent async
  // streams, and interleaved chunks (e.g. a stderr write landing mid-line)
  // would otherwise corrupt a shared buffer and silently drop step lines.
  const onLine = (line) => {
    appendLog(line);
    handleOutputLine(line);
  };
  const feedOut = makeLineFeeder(onLine);
  const feedErr = makeLineFeeder(onLine);
  child.stdout.on('data', feedOut);
  child.stderr.on('data', feedErr);

  child.on('close', async (exitCode) => {
    currentChild = null;
    const wasStopped = stopRequested;
    feedOut.flush();
    feedErr.flush();

    // Run regardless of exitCode/stoppedByUser — a stopped or crashed run is
    // exactly the case where the spec's own afterAll never got to flip its
    // event back to Draft, so this can't be skipped just because the run
    // "failed" or was cut short.
    if (resolved.some((f) => f.startsWith('tests/summitEvents/'))) {
      appendLog('--- Parking every known Summit event back to Draft (safety net) ---');
      await draftAllSummitEvents(env);
    }

    let finalSteps = runState.stepOrder.map((k) => runState.stepsByKey[k]);
    try {
      const allureSteps = loadAllureRunResults(ALLURE_RESULTS_DIR);
      if (allureSteps && allureSteps.length) finalSteps = allureSteps;
    } catch (err) {
      appendLog(`Could not reconcile counts with Allure results: ${err.message}`);
    }
    const counts = finalSteps.reduce((acc, s) => {
      acc[s.status] = (acc[s.status] || 0) + 1;
      return acc;
    }, {});

    runState.status = 'generating-report';
    broadcast('status', publicStatus());

    const reportDirName = `allure-report-${startedAt}`;
    const reportDir = path.join(REPORTS_DIR, reportDirName);
    let reportUrl = null;
    try {
      await runAllureGenerate(reportDir);
      await fsp.rm(LATEST_REPORT_DIR, { recursive: true, force: true });
      await fsp.cp(reportDir, LATEST_REPORT_DIR, { recursive: true });
      reportUrl = `/reports/${reportDirName}/index.html`;
    } catch (err) {
      appendLog(`Failed to generate Allure report: ${err.message}`);
    }

    const entry = {
      startedAt,
      files: resolved,
      project: project || 'all',
      env: env || 'ueptest',
      headed: isHeaded,
      exitCode,
      reportUrl,
      total: finalSteps.length,
      passed: counts.passed || 0,
      failed: counts.failed || 0,
      skipped: counts.skipped || 0,
      steps: finalSteps,
      stoppedByUser: wasStopped,
    };
    history.unshift(entry);
    history = history.slice(0, 20);

    runState = { status: 'idle', last: entry };
    broadcast('status', publicStatus());
  });

  child.on('error', (err) => {
    currentChild = null;
    appendLog(`Failed to start test run: ${err.message}`);
    runState = { status: 'idle', last: { startedAt, files: resolved, project, env, headed: isHeaded, exitCode: -1, reportUrl: null, total: 0, passed: 0, failed: 0, skipped: 0, steps: [], stoppedByUser: false } };
    broadcast('status', publicStatus());
  });

  res.status(202).json({ started: true });
});

const server = app.listen(PORT, () => {
  console.log(`BU Automation dashboard running at http://localhost:${PORT}`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`Port ${PORT} is already in use — the dashboard is likely already running at http://localhost:${PORT}`);
    process.exit(0);
  }
  throw err;
});
