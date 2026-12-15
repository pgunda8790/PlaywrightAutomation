const treeEl = document.getElementById('tree');
const searchBox = document.getElementById('searchBox');
const envSelect = document.getElementById('envSelect');
const projectSelect = document.getElementById('projectSelect');
const modeSelect = document.getElementById('modeSelect');
const runSelectedBtn = document.getElementById('runSelectedBtn');
const statusBadge = document.getElementById('statusBadge');
const progressSummaryEl = document.getElementById('progressSummary');
const progressListEl = document.getElementById('progressList');
const toggleRawLogBtn = document.getElementById('toggleRawLog');
const rawLogEl = document.getElementById('console');
const reportLinkEl = document.getElementById('reportLink');
const historyEl = document.getElementById('history');
const previewInfoEl = document.getElementById('previewInfo');

const selected = new Set();
const expandedPaths = new Set();
let treeData = [];
let isRunning = false;
let canStop = false;

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function formatTimestamp(stamp) {
  const m = stamp.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/);
  if (!m) return stamp;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  if (Number.isNaN(d.getTime())) return stamp;
  const opts = { dateStyle: 'medium', timeStyle: 'medium' };
  const ist = d.toLocaleString('en-US', { ...opts, timeZone: 'Asia/Kolkata' });
  const et = d.toLocaleString('en-US', { ...opts, timeZone: 'America/New_York' });
  return `${ist} IST  ·  ${et} ET`;
}

// The Recruitment Manager "Data Entry Form" wizard the Ugrad suite drives
// is only reachable in apstage today (sptest/ueptest land on a different
// app with no Recruitment Manager) — mirrors the server-side guard in
// /api/run. When every selected file lives under tests/ugrad/, the env
// dropdown is locked to apstage; any other selection (including mixed-in
// with non-Ugrad files) leaves every environment available as normal.
const UGRAD_ONLY_ENV = 'apstage';
function isUgradOnlySelection() {
  return selected.size > 0 && [...selected].every((p) => p.startsWith('tests/ugrad/'));
}
function applyUgradEnvRestriction() {
  const restricted = isUgradOnlySelection();
  for (const opt of envSelect.options) {
    opt.disabled = restricted && opt.value !== UGRAD_ONLY_ENV;
  }
  if (restricted) envSelect.value = UGRAD_ONLY_ENV;
}

function updateRunSelectedState() {
  if (isRunning) {
    runSelectedBtn.textContent = '⏹ Stop';
    runSelectedBtn.className = 'btn-stop';
    runSelectedBtn.disabled = !canStop;
  } else {
    runSelectedBtn.textContent = `▶️ Run Selected (${selected.size})`;
    runSelectedBtn.className = 'btn-primary';
    runSelectedBtn.disabled = selected.size === 0;
  }
}

function setRunButtonsDisabled(disabled) {
  const wasRunning = isRunning;
  isRunning = disabled;
  updateRunSelectedState();
  if (wasRunning && !disabled) debouncedUpdatePreview();
}

function currentFilters() {
  return {
    project: projectSelect.value || undefined,
    env: envSelect.value || undefined,
    headed: modeSelect.value !== 'headless',
  };
}

function formatDuration(ms) {
  if (ms == null) return null;
  const minutes = ms / 60000;
  if (minutes < 1) return '<1 min';
  if (minutes < 90) return `~${Math.round(minutes)} min`;
  return `~${(minutes / 60).toFixed(1)} hr`;
}

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

// Live count (and rough duration estimate, from this dashboard's own run
// history) of how many tests the current selection would actually run -
// shown before Run is even clicked, so a stale execute=yes row left on in a
// data sheet doesn't turn into a surprise multi-hour run. requestId guards
// against an older, slower preview call overwriting a newer one's result.
let previewRequestId = 0;
async function updatePreview() {
  if (isRunning || selected.size === 0) {
    previewInfoEl.innerHTML = '';
    return;
  }
  const requestId = ++previewRequestId;
  const { project, env } = currentFilters();
  previewInfoEl.innerHTML = '<span class="muted">Checking how many scenarios this will run…</span>';
  try {
    const res = await fetch('/api/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: [...selected], project, env }),
    });
    if (requestId !== previewRequestId) return;
    const body = await res.json();
    if (!res.ok) {
      previewInfoEl.innerHTML = `<span class="muted">Could not preview: ${escapeHtml(body.error || 'unknown error')}</span>`;
      return;
    }
    const estTxt = formatDuration(body.estimatedTotalMs);
    const big = body.count > body.confirmThreshold;
    previewInfoEl.innerHTML = `<span class="preview-count ${big ? 'warn' : ''}">This will run ${body.count} scenario${body.count === 1 ? '' : 's'}${estTxt ? ` (${estTxt} est.)` : ''}${big ? ' — you’ll be asked to confirm' : ''}</span>`;
  } catch (err) {
    if (requestId !== previewRequestId) return;
    previewInfoEl.innerHTML = `<span class="muted">Could not preview: ${escapeHtml(err.message)}</span>`;
  }
}
const debouncedUpdatePreview = debounce(updatePreview, 400);

async function postRun(files, project, env, headed, confirmed) {
  return fetch('/api/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files, project, env, headed, confirmed }),
  });
}

async function runFiles(files) {
  const { project, env, headed } = currentFilters();
  let res = await postRun(files, project, env, headed, false);

  if (res.status === 409) {
    const body = await res.json().catch(() => ({}));
    if (body.requiresConfirmation) {
      const estTxt = formatDuration(body.estimatedTotalMs);
      const proceed = confirm(
        `This selection will run ${body.count} scenario${body.count === 1 ? '' : 's'}${estTxt ? ` (estimated ${estTxt})` : ''}.\n\n`
        + `This creates real records in Salesforce and may take a long time. Continue?`
      );
      if (!proceed) return;
      res = await postRun(files, project, env, headed, true);
    } else {
      alert(body.error || 'A run is already in progress.');
      return;
    }
  }

  rawLogEl.textContent = '';
  reportLinkEl.innerHTML = '';
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    alert(body.error || 'Failed to start run');
  }
}

async function stopRun() {
  if (!confirm('Stop the current test run?\n\nIf a test is mid-step against Salesforce, this may leave a partially created record behind.')) {
    return;
  }
  runSelectedBtn.disabled = true;
  const res = await fetch('/api/stop', { method: 'POST' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    alert(body.error || 'Failed to stop the run');
    runSelectedBtn.disabled = !canStop;
  }
}

// ---------- Tree ----------
function filterTree(nodes, term) {
  if (!term) return nodes;
  const lower = term.toLowerCase();
  const result = [];
  for (const node of nodes) {
    if (node.type === 'file') {
      if (node.name.toLowerCase().includes(lower)) result.push(node);
    } else if (node.name.toLowerCase().includes(lower)) {
      result.push(node);
    } else {
      const children = filterTree(node.children, term);
      if (children.length) result.push({ ...node, children });
    }
  }
  return result;
}

function renderTree(nodes, container) {
  for (const node of nodes) {
    const wrapper = document.createElement('div');
    wrapper.className = node.type === 'dir' ? 'tree-node tree-dir' : 'tree-node tree-file';

    const row = document.createElement('div');
    row.className = 'row';

    if (node.type === 'dir') {
      const searchActive = searchBox.value.trim().length > 0;
      const isExpanded = searchActive || expandedPaths.has(node.path);

      const toggleFn = () => {
        if (expandedPaths.has(node.path)) expandedPaths.delete(node.path);
        else expandedPaths.add(node.path);
        renderTreeFromState();
      };

      const toggle = document.createElement('span');
      toggle.className = 'toggle';
      toggle.textContent = isExpanded ? '▾' : '▸';
      toggle.onclick = toggleFn;
      row.appendChild(toggle);

      const label = document.createElement('span');
      label.className = 'name clickable';
      label.textContent = `\u{1F4C1} ${node.name}`;
      label.onclick = toggleFn;
      row.appendChild(label);

      wrapper.appendChild(row);
      if (isExpanded) {
        const childContainer = document.createElement('div');
        renderTree(node.children, childContainer);
        wrapper.appendChild(childContainer);
      }
    } else {
      const spacer = document.createElement('span');
      spacer.className = 'toggle';
      row.appendChild(spacer);

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = selected.has(node.path);
      checkbox.onchange = () => {
        if (checkbox.checked) selected.add(node.path);
        else selected.delete(node.path);
        applyUgradEnvRestriction();
        updateRunSelectedState();
        debouncedUpdatePreview();
      };
      row.appendChild(checkbox);

      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = `\u{1F4C4} ${node.name}`;
      row.appendChild(label);

      wrapper.appendChild(row);
    }

    container.appendChild(wrapper);
  }
}

function renderTreeFromState() {
  treeEl.innerHTML = '';
  renderTree(filterTree(treeData, searchBox.value.trim()), treeEl);
}

searchBox.addEventListener('input', renderTreeFromState);
envSelect.addEventListener('change', debouncedUpdatePreview);
projectSelect.addEventListener('change', debouncedUpdatePreview);
runSelectedBtn.onclick = () => (isRunning ? stopRun() : runFiles([...selected]));

toggleRawLogBtn.onclick = () => {
  const hidden = rawLogEl.hasAttribute('hidden');
  if (hidden) {
    rawLogEl.removeAttribute('hidden');
    toggleRawLogBtn.textContent = 'Hide technical details ▴';
  } else {
    rawLogEl.setAttribute('hidden', '');
    toggleRawLogBtn.textContent = 'Show technical details ▾';
  }
};

// ---------- Progress ----------
function extractProgressData(status) {
  if (status.status === 'running' || status.status === 'generating-report') {
    return { steps: status.steps || [], total: status.total, running: true };
  }
  if (status.last) {
    return { steps: status.last.steps || [], total: status.last.total, running: false };
  }
  return { steps: [], total: null, running: false };
}

function renderProgress(status) {
  const { steps, total, running } = extractProgressData(status);
  const passed = steps.filter((s) => s.status === 'passed').length;
  const failed = steps.filter((s) => s.status === 'failed').length;
  const skipped = steps.filter((s) => s.status === 'skipped').length;

  progressSummaryEl.innerHTML = `
    <span class="chip pass">✅ ${passed} passed</span>
    <span class="chip fail">❌ ${failed} failed</span>
    ${skipped ? `<span class="chip skip">⚪ ${skipped} skipped</span>` : ''}
    ${total ? `<span class="chip total">${steps.length} / ${total} tests</span>` : ''}
  `;

  progressListEl.innerHTML = '';
  if (!steps.length && !running) {
    progressListEl.innerHTML = '<p class="muted">No runs yet — pick a test or suite on the left and click Run.</p>';
    return;
  }

  for (const step of steps) {
    const row = document.createElement('div');
    row.className = `progress-row ${step.status}`;
    const icon = step.status === 'passed' ? '✅' : step.status === 'failed' ? '❌' : '⚪';
    const attemptTxt = step.attempt > 1 ? ` (attempt ${step.attempt})` : '';
    const durationTxt = step.durationMs != null ? ` · ${(step.durationMs / 1000).toFixed(1)}s` : '';
    row.innerHTML = `<span>${icon}</span><span class="title">${escapeHtml(step.title)}${attemptTxt}</span><span class="meta">${escapeHtml(step.project)}${durationTxt}</span>`;
    progressListEl.appendChild(row);
  }

  if (running && (total == null || steps.length < total)) {
    const row = document.createElement('div');
    row.className = 'progress-row pending';
    row.innerHTML = `<span>⏳</span><span class="title">Running test ${steps.length + 1}${total ? ` of ${total}` : ''}...</span>`;
    progressListEl.appendChild(row);
  }
}

function renderHistory(entries) {
  historyEl.innerHTML = '';
  if (!entries.length) {
    historyEl.innerHTML = '<p class="muted">No runs yet.</p>';
    return;
  }
  for (const e of entries) {
    const div = document.createElement('div');
    div.className = 'history-entry';
    const verdictClass = e.stoppedByUser ? 'stopped' : e.failed > 0 ? 'fail' : 'pass';
    const skippedTxt = e.skipped ? ` · ${e.skipped} skipped` : '';
    const link = e.reportUrl ? ` · <a href="${e.reportUrl}" target="_blank">Report</a>` : '';
    const verdictText = e.stoppedByUser
      ? `⏹ Stopped — ${e.passed} passed, ${e.failed} failed before stopping`
      : `${e.passed} passed · ${e.failed} failed${skippedTxt}`;
    const modeTxt = e.headed === false ? 'headless' : 'headed';
    const steps = e.steps || [];
    const testListHtml = steps.length
      ? `<details class="history-tests">
          <summary>${steps.length} test${steps.length === 1 ? '' : 's'} run — click to recheck</summary>
          <div class="history-test-list">
            ${steps.map((s) => {
              const icon = s.status === 'passed' ? '✅' : s.status === 'skipped' ? '⚪' : '❌';
              const attemptTxt = s.attempt > 1 ? ` (${s.attempt} attempts)` : '';
              const durationTxt = s.durationMs != null ? ` · ${(s.durationMs / 1000).toFixed(1)}s` : '';
              return `<div class="history-test-row ${s.status}"><span>${icon}</span><span class="title">${escapeHtml(s.title)}${attemptTxt}</span><span class="meta">${escapeHtml(s.project)}${durationTxt}</span></div>`;
            }).join('')}
          </div>
        </details>`
      : '';
    div.innerHTML = `
      <div class="history-verdict ${verdictClass}">${verdictText}</div>
      <div class="history-meta">${escapeHtml(e.env)} / ${escapeHtml(e.project)} / ${modeTxt} · ${e.files.length} file(s) selected</div>
      <div class="history-time">${formatTimestamp(e.startedAt)}${link}</div>
      ${testListHtml}
    `;
    historyEl.appendChild(div);
  }
}

function applyStatus(status) {
  const running = status.status === 'running' || status.status === 'generating-report';
  canStop = status.status === 'running';
  setRunButtonsDisabled(running);
  renderProgress(status);

  let badgeClass = status.status;
  let badgeText = 'Idle';
  if (status.status === 'running') {
    const modeTxt = status.headed === false ? 'headless' : 'headed';
    badgeText = `Running · ${status.env} / ${status.project} / ${modeTxt}`;
  } else if (status.status === 'generating-report') {
    badgeText = 'Generating Allure report…';
  } else if (status.status === 'idle' && status.last) {
    if (status.last.stoppedByUser) {
      badgeClass = 'stopped';
      badgeText = `Stopped by you — ${status.last.passed} passed, ${status.last.failed} failed`;
    } else {
      badgeClass = status.last.failed > 0 ? 'done-fail' : 'done-pass';
      badgeText = `Last run: ${status.last.passed} passed, ${status.last.failed} failed`;
    }
    if (status.last.reportUrl) {
      reportLinkEl.innerHTML = `<a href="${status.last.reportUrl}" target="_blank">📄 View Allure Report</a>`;
    }
    fetch('/api/history').then((r) => r.json()).then(renderHistory);
  }
  statusBadge.className = `badge ${badgeClass}`;
  statusBadge.textContent = badgeText;
}

function connectStream() {
  const es = new EventSource('/api/stream');
  es.addEventListener('log', (evt) => {
    const line = JSON.parse(evt.data);
    if (!line) return;
    rawLogEl.textContent += line + '\n';
    rawLogEl.scrollTop = rawLogEl.scrollHeight;
  });
  es.addEventListener('status', (evt) => applyStatus(JSON.parse(evt.data)));
}

async function init() {
  const [tree, envs, projects, status, history] = await Promise.all([
    fetch('/api/tests').then((r) => r.json()),
    fetch('/api/environments').then((r) => r.json()),
    fetch('/api/projects').then((r) => r.json()),
    fetch('/api/status').then((r) => r.json()),
    fetch('/api/history').then((r) => r.json()),
  ]);

  treeData = tree;

  envs.forEach((name) => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    if (name === 'ueptest') opt.selected = true;
    envSelect.appendChild(opt);
  });

  projects.forEach((name) => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    projectSelect.appendChild(opt);
  });

  renderTreeFromState();
  applyUgradEnvRestriction();
  applyStatus(status);
  renderHistory(history);
  connectStream();
}

init();
