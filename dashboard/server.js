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
// reporter needed — this is just text parsing of stdout. ----
const RUNNING_RE = /^Running (\d+) tests? using \d+ worker/;
const STEP_RE = /^\s*(ok|x|-)\s+\d+\s+\[([^\]]+)\]\s+›\s+(.+?):(\d+):(\d+)\s+›\s+(.+?)\s+\(([\d.]+m?s)\)\s*$/u;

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
    const status = symbol === 'ok' ? 'passed' : symbol === 'x' ? 'failed' : 'skipped';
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

app.post('/api/stop', async (req, res) => {
  if (runState.status !== 'running' || !currentChild) {
    return res.status(409).json({ error: 'No test run is currently in progress.' });
  }
  stopRequested = true;
  appendLog('--- Stop requested by user — terminating test run ---');
  await killProcessTree(currentChild.pid);
  res.json({ stopping: true });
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

app.post('/api/run', async (req, res) => {
  if (runState.status === 'running' || runState.status === 'generating-report') {
    return res.status(409).json({ error: 'A run is already in progress. Wait for it to finish before starting another.' });
  }

  const { files, project, env, headed } = req.body || {};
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
  const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, TEST_ENV: env || 'ueptest', PW_HEADLESS: isHeaded ? 'false' : 'true' },
  });
  currentChild = child;

  const feed = makeLineFeeder((line) => {
    appendLog(line);
    handleOutputLine(line);
  });
  child.stdout.on('data', feed);
  child.stderr.on('data', feed);

  child.on('close', async (exitCode) => {
    currentChild = null;
    const wasStopped = stopRequested;
    feed.flush();
    const finalSteps = runState.stepOrder.map((k) => runState.stepsByKey[k]);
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
