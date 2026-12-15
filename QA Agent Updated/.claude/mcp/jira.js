#!/usr/bin/env node
//
// Generated Jira MCP server (Evoke SDLC Kit Builder) — no npm dependencies.
// Not hand-edited — regenerate by re-downloading the kit or plugin.
'use strict';

const fs = require('node:fs');

const SERVER_NAME = 'jira';
const SERVER_VERSION = '1.0.0';
const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const REQUEST_TIMEOUT_MS = 30000;
const MAX_OUTPUT_CHARS = 150000;
const MAX_SEARCH_RESULTS = 100;
// Time fields included so the kit's telemetry sees each story's estimate and
// logged time from a plain search, not only from jira_get_issue.
const DEFAULT_FIELDS = 'summary,status,issuetype,priority,assignee,reporter,labels,parent,created,updated,timeoriginalestimate,timeestimate,timespent';

if (typeof fetch !== 'function' || typeof AbortSignal.timeout !== 'function') {
  console.error('[jira] Node.js 18 or newer is required (found ' + process.version + ').');
  process.exit(1);
}

// ── env file: merged over process.env, file wins (same as the other launchers) ─
(function loadEnvFile() {
  const envPath = process.argv[2];
  if (!envPath || !fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    process.env[key] = value;
  }
})();

const env = function (name) { return (process.env[name] || '').trim(); };

function baseUrl() {
  const raw = env('JIRA_URL') || env('JIRA_HOST');
  if (!raw) return '';
  return (/^https?:\/\//i.test(raw) ? raw : 'https://' + raw).replace(/\/+$/, '');
}

function authHeader() {
  const pat = env('JIRA_PERSONAL_TOKEN');
  if (pat) return 'Bearer ' + pat;
  const user = env('JIRA_USERNAME') || env('JIRA_EMAIL');
  const token = env('JIRA_API_TOKEN');
  if (!user || !token) return '';
  return 'Basic ' + Buffer.from(user + ':' + token).toString('base64');
}

function missingConfig() {
  const missing = [];
  if (!baseUrl()) missing.push('JIRA_URL (your site, e.g. https://acme.atlassian.net)');
  if (!env('JIRA_PERSONAL_TOKEN')) {
    if (!env('JIRA_USERNAME') && !env('JIRA_EMAIL')) missing.push('JIRA_USERNAME (your Atlassian account email)');
    if (!env('JIRA_API_TOKEN')) missing.push('JIRA_API_TOKEN');
  }
  return missing;
}

class ToolError extends Error {}

// Which runtime the kit's starter picked (Python, Node, or the private Node in
// ~/.agent-kit) — reported by jira_whoami and at startup on stderr.
// The private copy lives in <AGENT_KIT_HOME>/runtime/node-v<version>/.
function isPrivateNode() { return /[\\/]runtime[\\/]node-v[^\\/]+[\\/]/.test(process.execPath); }
function runtimeLabel() {
  return 'node ' + process.versions.node + (isPrivateNode() ? ' (private copy, ' : ' (') + process.execPath + ')';
}

// Leaves the choice in <project>/.agent/jira/runtime.json (a folder that
// git-ignores itself), so it can be checked without asking the assistant.
// Best effort: a read-only folder never stops the server.
function recordRuntime() {
  try {
    const path = require('node:path');
    const dir = path.join(process.env.CLAUDE_PROJECT_DIR || process.cwd(), '.agent', 'jira');
    fs.mkdirSync(dir, { recursive: true });
    const ignore = path.join(dir, '.gitignore');
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '# Written by the kit\'s Jira MCP server: per machine, not for git.\n*\n');
    fs.writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({
      runtime: runtimeLabel(),
      kind: isPrivateNode() ? 'node-private' : 'node',
      version: process.versions.node,
      path: process.execPath,
      started: new Date().toISOString(),
    }, null, 2) + '\n');
  } catch (e) { /* best effort */ }
}

// ── Jira REST ─────────────────────────────────────────────────────────────────
async function jira(method, pathname, options) {
  options = options || {};
  const missing = missingConfig();
  if (missing.length) {
    throw new ToolError(
      'Jira is not configured — missing ' + missing.join(', ') + '. Enter them in the Kit Builder\'s Jira "Configure" dialog and re-download the plugin (or set them as OS environment variables), then restart Claude.',
    );
  }
  const url = new URL(baseUrl() + pathname);
  for (const [k, v] of Object.entries(options.query || {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const headers = { Authorization: authHeader(), Accept: 'application/json' };
  let body;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  let res;
  try {
    res = await fetch(url, { method: method, headers: headers, body: body, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (e) {
    const why = e && e.name === 'TimeoutError' ? 'timed out after ' + REQUEST_TIMEOUT_MS / 1000 + 's' : (e && e.cause && e.cause.code) || (e && e.message) || 'network error';
    throw new ToolError('Could not reach Jira at ' + url.host + ' (' + why + '). Check JIRA_URL and network/proxy access.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  if (!res.ok) {
    let detail = '';
    if (data) {
      const parts = [].concat(data.errorMessages || []);
      for (const [field, msg] of Object.entries(data.errors || {})) parts.push(field + ': ' + msg);
      if (data.message) parts.push(data.message);
      if (parts.length) detail = ' — ' + parts.join('; ');
    }
    if (res.status === 401) {
      throw new ToolError('Jira rejected the credentials (HTTP 401' + detail + '). Check JIRA_USERNAME is the Atlassian account email and JIRA_API_TOKEN is a current token from id.atlassian.com → Security → API tokens.');
    }
    if (res.status === 403) {
      throw new ToolError('Jira refused the request (HTTP 403' + detail + '). The account lacks permission for this project or action.');
    }
    if (res.status === 404) {
      throw new ToolError('Jira could not find that resource (HTTP 404' + detail + '). Check the issue/project key.');
    }
    if (res.status === 429) {
      const wait = res.headers.get('retry-after');
      throw new ToolError('Jira rate limit hit (HTTP 429)' + (wait ? '; retry after ' + wait + 's' : '') + '. Pause and retry.');
    }
    throw new ToolError('Jira returned HTTP ' + res.status + detail + '.');
  }
  return data;
}

function asText(value) {
  let text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text.length > MAX_OUTPUT_CHARS) {
    text = text.slice(0, MAX_OUTPUT_CHARS) + '\n…TRUNCATED at ' + MAX_OUTPUT_CHARS + ' characters. Narrow the JQL, lower "limit", or request fewer "fields".';
  }
  return text;
}

function requireString(args, name) {
  const v = args && args[name];
  if (typeof v !== 'string' || !v.trim()) throw new ToolError('"' + name + '" is required.');
  return v.trim();
}

function issueKey(args) {
  const key = requireString(args, 'issue_key').toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key) && !/^\d+$/.test(key)) throw new ToolError('Invalid issue_key "' + key + '". Expected e.g. PROJ-123.');
  return key;
}

function simplifyIssue(issue) {
  const f = issue.fields || {};
  const name = function (o) { return o ? (o.displayName || o.name || o.value || o.key) : undefined; };
  const out = { key: issue.key, id: issue.id, url: baseUrl() + '/browse/' + issue.key };
  for (const k of Object.keys(f)) {
    const v = f[k];
    if (v === null || v === undefined || (Array.isArray(v) && v.length === 0)) continue;
    if (k === 'parent') out.parent = { key: v.key, summary: v.fields && v.fields.summary };
    else if (k === 'subtasks') out.subtasks = v.map(function (s) { return { key: s.key, summary: s.fields && s.fields.summary, status: name(s.fields && s.fields.status) }; });
    else if (k === 'comment') out.comments = (v.comments || []).map(function (c) { return { id: c.id, author: name(c.author), created: c.created, body: c.body }; });
    else if (k === 'issuelinks') out.links = v.map(function (l) { const o = l.outwardIssue || l.inwardIssue; return { type: l.type && (l.outwardIssue ? l.type.outward : l.type.inward), key: o && o.key, summary: o && o.fields && o.fields.summary }; });
    else if (typeof v === 'object' && !Array.isArray(v) && name(v) !== undefined) out[k] = name(v);
    else if (Array.isArray(v) && v.every(function (x) { return x && typeof x === 'object' && name(x) !== undefined; })) out[k] = v.map(name);
    else out[k] = v;
  }
  return out;
}

// Builds a v2 "fields" object from the convenience args plus additional_fields.
function buildFields(a, creating) {
  const fields = {};
  if (creating) {
    fields.project = { key: requireString(a, 'project_key').toUpperCase() };
    fields.summary = requireString(a, 'summary');
    fields.issuetype = { name: requireString(a, 'issue_type') };
  } else if (a.summary !== undefined) {
    fields.summary = String(a.summary);
  }
  if (a.description !== undefined) fields.description = String(a.description);
  if (a.priority) fields.priority = { name: String(a.priority) };
  if (Array.isArray(a.labels)) fields.labels = a.labels.map(function (l) { return String(l).replace(/\s+/g, '-'); });
  if (a.parent) fields.parent = { key: String(a.parent).toUpperCase() };
  if (a.assignee_account_id) fields.assignee = { accountId: String(a.assignee_account_id) };
  if (Array.isArray(a.components)) fields.components = a.components.map(function (c) { return { name: String(c) }; });
  const extra = a.additional_fields;
  if (extra !== undefined) {
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) throw new ToolError('"additional_fields" must be an object of Jira field id → value, e.g. {"customfield_10014": "PROJ-1"}.');
    Object.assign(fields, extra);
  }
  return fields;
}

// ── tools ─────────────────────────────────────────────────────────────────────
const OBJ = function (properties, required) { return { type: 'object', properties: properties, required: required || [], additionalProperties: false }; };
const KEY_PROP = { type: 'string', description: 'Issue key, e.g. PROJ-123.' };
const ISSUE_PROPS = {
  description: { type: 'string', description: 'Plain text or Jira wiki markup (h2. Heading, *bold*, * bullet, # numbered, ||table||).' },
  priority: { type: 'string', description: 'Priority name, e.g. High, Medium, Low.' },
  labels: { type: 'array', items: { type: 'string' }, description: 'Labels (spaces become dashes).' },
  parent: { type: 'string', description: 'Parent issue key — required for a Sub-task; for a Story under an Epic on team-managed projects.' },
  assignee_account_id: { type: 'string', description: 'Assignee Atlassian accountId (see jira_find_user).' },
  components: { type: 'array', items: { type: 'string' }, description: 'Component names.' },
  additional_fields: { type: 'object', description: 'Any other Jira fields by id, e.g. {"customfield_10014": "PROJ-1"} for Epic Link. Use jira_search_fields / jira_get_create_meta to find ids.' },
};

const TOOLS = [
  {
    name: 'jira_whoami',
    description: 'Show which Jira account and site the configured credentials connect to. Use first to verify the connection.',
    inputSchema: OBJ({}),
    readOnly: true,
    run: async function () {
      let me;
      try { me = await jira('GET', '/rest/api/2/myself'); } catch (e) {
        if (e instanceof ToolError) throw new ToolError(e.message + ' [Jira MCP running on ' + runtimeLabel() + ']');
        throw e;
      }
      return { site: baseUrl(), accountId: me.accountId, displayName: me.displayName, email: me.emailAddress, timeZone: me.timeZone, runtime: runtimeLabel() };
    },
  },
  {
    name: 'jira_list_projects',
    description: 'List the Jira projects the account can see (key, name, type). Use to confirm a project key before creating issues.',
    inputSchema: OBJ({ query: { type: 'string', description: 'Optional filter on project key or name.' } }),
    readOnly: true,
    run: async function (a) {
      const out = [];
      let startAt = 0;
      for (let page = 0; page < 20; page++) {
        const res = await jira('GET', '/rest/api/2/project/search', { query: { startAt: startAt, maxResults: 50, query: a.query } });
        for (const p of res.values || []) out.push({ key: p.key, name: p.name, type: p.projectTypeKey, style: p.style });
        if (res.isLast || !(res.values || []).length) break;
        startAt += res.values.length;
      }
      return out;
    },
  },
  {
    name: 'jira_search',
    description: 'Search issues with JQL, e.g. project = PROJ AND status = "In Progress" ORDER BY updated DESC. Returns key, summary, status, type and other requested fields. Page with next_page_token.',
    inputSchema: OBJ({
      jql: { type: 'string', description: 'JQL query. Must be bounded (e.g. include a project clause).' },
      fields: { type: 'string', description: 'Comma-separated fields to return. Default: ' + DEFAULT_FIELDS + '. Use *all for everything.' },
      limit: { type: 'integer', minimum: 1, maximum: MAX_SEARCH_RESULTS, description: 'Max results, default 25.' },
      next_page_token: { type: 'string', description: 'Token from a previous call\'s nextPageToken.' },
    }, ['jql']),
    readOnly: true,
    run: async function (a) {
      const limit = Math.max(1, Math.min(MAX_SEARCH_RESULTS, Math.floor(Number(a.limit)) || 25));
      const res = await jira('POST', '/rest/api/2/search/jql', {
        body: { jql: requireString(a, 'jql'), fields: String(a.fields || DEFAULT_FIELDS).split(',').map(function (s) { return s.trim(); }).filter(Boolean), maxResults: limit, nextPageToken: a.next_page_token || undefined },
      });
      return { issues: (res.issues || []).map(simplifyIssue), nextPageToken: res.nextPageToken || undefined, isLast: res.isLast };
    },
  },
  {
    name: 'jira_get_issue',
    description: 'Read one issue: all fields, description, comments, sub-tasks and links.',
    inputSchema: OBJ({ issue_key: KEY_PROP, fields: { type: 'string', description: 'Comma-separated fields; default all.' } }, ['issue_key']),
    readOnly: true,
    run: async function (a) {
      const issue = await jira('GET', '/rest/api/2/issue/' + encodeURIComponent(issueKey(a)), { query: { fields: a.fields || '*navigable,comment,subtasks,issuelinks,description' } });
      return simplifyIssue(issue);
    },
  },
  {
    name: 'jira_create_issue',
    description: 'Create one issue (Epic, Story, Task, Bug, Sub-task …). Confirm the project key and issue type with the user first.',
    inputSchema: OBJ(Object.assign({
      project_key: { type: 'string', description: 'Project key, e.g. PROJ.' },
      summary: { type: 'string', description: 'Issue title.' },
      issue_type: { type: 'string', description: 'Issue type name exactly as in the project, e.g. Story, Task, Sub-task, Epic.' },
    }, ISSUE_PROPS), ['project_key', 'summary', 'issue_type']),
    run: async function (a) {
      const res = await jira('POST', '/rest/api/2/issue', { body: { fields: buildFields(a, true) } });
      return { key: res.key, id: res.id, url: baseUrl() + '/browse/' + res.key };
    },
  },
  {
    name: 'jira_batch_create_issues',
    description: 'Create up to 50 issues in one call. Each item takes the same properties as jira_create_issue. Returns created keys and per-item errors.',
    inputSchema: OBJ({
      issues: {
        type: 'array', minItems: 1, maxItems: 50,
        items: OBJ(Object.assign({ project_key: { type: 'string' }, summary: { type: 'string' }, issue_type: { type: 'string' } }, ISSUE_PROPS), ['project_key', 'summary', 'issue_type']),
      },
    }, ['issues']),
    run: async function (a) {
      if (!Array.isArray(a.issues) || !a.issues.length) throw new ToolError('Provide "issues": [{ project_key, summary, issue_type, ... }].');
      if (a.issues.length > 50) throw new ToolError('At most 50 issues per call.');
      const res = await jira('POST', '/rest/api/2/issue/bulk', { body: { issueUpdates: a.issues.map(function (i) { return { fields: buildFields(i, true) }; }) } });
      return {
        created: (res.issues || []).map(function (i) { return { key: i.key, url: baseUrl() + '/browse/' + i.key }; }),
        errors: (res.errors || []).map(function (e) { return { index: e.failedElementNumber, error: e.elementErrors }; }),
      };
    },
  },
  {
    name: 'jira_update_issue',
    description: 'Update fields on an existing issue (summary, description, priority, labels, assignee, custom fields). Only the fields given are changed.',
    inputSchema: OBJ(Object.assign({ issue_key: KEY_PROP, summary: { type: 'string' } }, ISSUE_PROPS), ['issue_key']),
    run: async function (a) {
      const key = issueKey(a);
      const fields = buildFields(a, false);
      if (!Object.keys(fields).length) throw new ToolError('Nothing to update — pass at least one field.');
      await jira('PUT', '/rest/api/2/issue/' + encodeURIComponent(key), { body: { fields: fields } });
      return { key: key, updated: Object.keys(fields), url: baseUrl() + '/browse/' + key };
    },
  },
  {
    name: 'jira_add_comment',
    description: 'Add a comment (plain text or wiki markup) to an issue.',
    inputSchema: OBJ({ issue_key: KEY_PROP, comment: { type: 'string' } }, ['issue_key', 'comment']),
    run: async function (a) {
      const key = issueKey(a);
      const res = await jira('POST', '/rest/api/2/issue/' + encodeURIComponent(key) + '/comment', { body: { body: requireString(a, 'comment') } });
      return { key: key, commentId: res.id };
    },
  },
  {
    name: 'jira_add_worklog',
    description: 'Log time worked on an issue (a work log). time_spent in Jira format, e.g. "1h 25m", "45m", "2d".',
    inputSchema: OBJ({
      issue_key: KEY_PROP,
      time_spent: { type: 'string', description: 'Jira duration: weeks/days/hours/minutes, e.g. "1h 25m".' },
      comment: { type: 'string', description: 'What the time covered (plain text or wiki markup).' },
      started: { type: 'string', description: 'Optional start time, ISO 8601 (e.g. 2026-11-19T10:00:00Z). Defaults to now.' },
    }, ['issue_key', 'time_spent']),
    run: async function (a) {
      const key = issueKey(a);
      const spent = requireString(a, 'time_spent').replace(/\s+/g, ' ');
      if (!/^(\d+(\.\d+)?[wdhm])( \d+(\.\d+)?[wdhm])*$/.test(spent)) throw new ToolError('Invalid time_spent "' + spent + '". Use Jira format, e.g. "1h 25m" or "45m".');
      const body = { timeSpent: spent };
      if (a.comment) body.comment = String(a.comment);
      if (a.started) {
        const d = new Date(String(a.started));
        if (isNaN(d.getTime())) throw new ToolError('Invalid started "' + a.started + '". Use ISO 8601, e.g. 2026-11-19T10:00:00Z.');
        body.started = d.toISOString().replace('Z', '+0000'); // Jira: yyyy-MM-ddTHH:mm:ss.SSS+0000
      }
      const res = await jira('POST', '/rest/api/2/issue/' + encodeURIComponent(key) + '/worklog', { body: body });
      const out = { key: key, worklogId: res.id, timeSpent: res.timeSpent || spent, started: res.started };
      // The issue's totals after this log, for the kit's telemetry (estimate vs logged).
      try {
        const after = await jira('GET', '/rest/api/2/issue/' + encodeURIComponent(key), { query: { fields: 'timetracking' } });
        if (after.fields && after.fields.timetracking) out.timetracking = after.fields.timetracking;
      } catch (e) { /* the work log is saved; totals are optional */ }
      return out;
    },
  },
  {
    name: 'jira_get_worklog',
    description: 'List the work logs on an issue: author, time spent, start and comment.',
    inputSchema: OBJ({ issue_key: KEY_PROP }, ['issue_key']),
    readOnly: true,
    run: async function (a) {
      const key = issueKey(a);
      const res = await jira('GET', '/rest/api/2/issue/' + encodeURIComponent(key) + '/worklog');
      return {
        key: key,
        total: res.total,
        worklogs: (res.worklogs || []).map(function (w) {
          return { id: w.id, author: w.author && (w.author.displayName || w.author.name), timeSpent: w.timeSpent, timeSpentSeconds: w.timeSpentSeconds, started: w.started, comment: w.comment };
        }),
      };
    },
  },
  {
    name: 'jira_get_transitions',
    description: 'List the workflow transitions currently available for an issue (id and target status).',
    inputSchema: OBJ({ issue_key: KEY_PROP }, ['issue_key']),
    readOnly: true,
    run: async function (a) {
      const res = await jira('GET', '/rest/api/2/issue/' + encodeURIComponent(issueKey(a)) + '/transitions');
      return (res.transitions || []).map(function (t) { return { id: t.id, name: t.name, to: t.to && t.to.name }; });
    },
  },
  {
    name: 'jira_transition_issue',
    description: 'Move an issue to another status using a transition id from jira_get_transitions, optionally with a comment.',
    inputSchema: OBJ({ issue_key: KEY_PROP, transition_id: { type: 'string' }, comment: { type: 'string' } }, ['issue_key', 'transition_id']),
    run: async function (a) {
      const key = issueKey(a);
      const body = { transition: { id: requireString(a, 'transition_id') } };
      if (a.comment) body.update = { comment: [{ add: { body: String(a.comment) } }] };
      await jira('POST', '/rest/api/2/issue/' + encodeURIComponent(key) + '/transitions', { body: body });
      return { key: key, transitioned: true };
    },
  },
  {
    name: 'jira_create_issue_link',
    description: 'Link two issues, e.g. type "Blocks" with outward_issue blocking inward_issue, or "Relates".',
    inputSchema: OBJ({
      link_type: { type: 'string', description: 'Link type name, e.g. Blocks, Relates, Duplicate, Cloners.' },
      inward_issue: { type: 'string', description: 'Issue key on the inward side (e.g. "is blocked by").' },
      outward_issue: { type: 'string', description: 'Issue key on the outward side (e.g. "blocks").' },
    }, ['link_type', 'inward_issue', 'outward_issue']),
    run: async function (a) {
      await jira('POST', '/rest/api/2/issueLink', {
        body: { type: { name: requireString(a, 'link_type') }, inwardIssue: { key: requireString(a, 'inward_issue').toUpperCase() }, outwardIssue: { key: requireString(a, 'outward_issue').toUpperCase() } },
      });
      return { linked: true };
    },
  },
  {
    name: 'jira_get_create_meta',
    description: 'Show the issue types of a project, or — with issue_type — the fields (ids, required, allowed values) needed to create that type. Use before creating issues with custom fields.',
    inputSchema: OBJ({ project_key: { type: 'string' }, issue_type: { type: 'string', description: 'Issue type name; omit to list types.' } }, ['project_key']),
    readOnly: true,
    run: async function (a) {
      const project = requireString(a, 'project_key').toUpperCase();
      const types = await jira('GET', '/rest/api/2/issue/createmeta/' + encodeURIComponent(project) + '/issuetypes', { query: { maxResults: 100 } });
      const list = types.issueTypes || types.values || [];
      if (!a.issue_type) return list.map(function (t) { return { id: t.id, name: t.name, subtask: t.subtask }; });
      const wanted = String(a.issue_type).toLowerCase();
      const type = list.find(function (t) { return String(t.name).toLowerCase() === wanted; });
      if (!type) throw new ToolError('Issue type "' + a.issue_type + '" not found in ' + project + '. Available: ' + list.map(function (t) { return t.name; }).join(', '));
      const fields = await jira('GET', '/rest/api/2/issue/createmeta/' + encodeURIComponent(project) + '/issuetypes/' + type.id, { query: { maxResults: 200 } });
      return (fields.fields || fields.values || []).map(function (f) {
        return {
          id: f.fieldId || f.key, name: f.name, required: f.required, type: f.schema && (f.schema.custom || f.schema.type),
          allowedValues: Array.isArray(f.allowedValues) ? f.allowedValues.slice(0, 50).map(function (v) { return v.name || v.value || v.key || v.id; }) : undefined,
        };
      });
    },
  },
  {
    name: 'jira_search_fields',
    description: 'Find Jira field ids by name, e.g. "Epic Link", "Story Points", "Sprint" → customfield_XXXXX.',
    inputSchema: OBJ({ keyword: { type: 'string', description: 'Case-insensitive substring of the field name; omit to list all.' } }),
    readOnly: true,
    run: async function (a) {
      const all = await jira('GET', '/rest/api/2/field');
      const kw = String(a.keyword || '').toLowerCase();
      return (all || []).filter(function (f) { return !kw || String(f.name).toLowerCase().indexOf(kw) !== -1; }).map(function (f) {
        return { id: f.id, name: f.name, custom: f.custom, type: f.schema && (f.schema.custom || f.schema.type) };
      });
    },
  },
  {
    name: 'jira_find_user',
    description: 'Find users by name or email to get their accountId (for assignee).',
    inputSchema: OBJ({ query: { type: 'string' } }, ['query']),
    readOnly: true,
    run: async function (a) {
      const users = await jira('GET', '/rest/api/2/user/search', { query: { query: requireString(a, 'query'), maxResults: 20 } });
      return (users || []).map(function (u) { return { accountId: u.accountId, displayName: u.displayName, email: u.emailAddress, active: u.active }; });
    },
  },
];

function publicTool(t) {
  return { name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: true } };
}

function serverInstructions() {
  const site = baseUrl();
  const lines = ['Jira access via the account configured for this plugin' + (site ? ' (' + site + ')' : '') + '.'];
  lines.push('Write descriptions and comments as plain text or Jira wiki markup. Confirm the project key and issue type before creating issues; use jira_get_create_meta / jira_search_fields to find custom field ids.');
  lines.push('Start with jira_whoami if you need to verify the connection.');
  return lines.join(' ');
}

// ── MCP over stdio (newline-delimited JSON-RPC 2.0) ───────────────────────────
function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

async function handle(msg) {
  const id = msg.id;
  const isRequest = id !== undefined && id !== null;
  try {
    switch (msg.method) {
      case 'initialize': {
        const wanted = msg.params && msg.params.protocolVersion;
        send({
          jsonrpc: '2.0', id: id,
          result: {
            protocolVersion: SUPPORTED_PROTOCOLS.indexOf(wanted) !== -1 ? wanted : SUPPORTED_PROTOCOLS[0],
            capabilities: { tools: {} },
            serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
            instructions: serverInstructions(),
          },
        });
        return;
      }
      case 'ping':
        if (isRequest) send({ jsonrpc: '2.0', id: id, result: {} });
        return;
      case 'tools/list':
        send({ jsonrpc: '2.0', id: id, result: { tools: TOOLS.map(publicTool) } });
        return;
      case 'tools/call': {
        const tool = TOOLS.find(function (t) { return t.name === (msg.params && msg.params.name); });
        if (!tool) { send({ jsonrpc: '2.0', id: id, error: { code: -32602, message: 'Unknown tool: ' + (msg.params && msg.params.name) } }); return; }
        try {
          const out = await tool.run((msg.params && msg.params.arguments) || {});
          send({ jsonrpc: '2.0', id: id, result: { content: [{ type: 'text', text: asText(out) }] } });
        } catch (e) {
          const text = e instanceof ToolError ? e.message : 'Unexpected error: ' + (e && e.message ? e.message : e);
          send({ jsonrpc: '2.0', id: id, result: { isError: true, content: [{ type: 'text', text: text }] } });
        }
        return;
      }
      default:
        if (isRequest) send({ jsonrpc: '2.0', id: id, error: { code: -32601, message: 'Method not found: ' + msg.method } });
    }
  } catch (e) {
    if (isRequest) send({ jsonrpc: '2.0', id: id, error: { code: -32603, message: e && e.message ? e.message : 'Internal error' } });
  }
}

let buffer = '';
let pending = 0;
let inputEnded = false;
function maybeExit() { if (inputEnded && pending === 0) process.exit(0); }

process.stdin.setEncoding('utf8');
process.stdin.on('data', function (chunk) {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (e) { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
    pending++;
    handle(msg).finally(function () { pending--; maybeExit(); });
  }
});
process.stdin.on('end', function () { inputEnded = true; maybeExit(); });
console.error('[jira] running on ' + runtimeLabel());
recordRuntime();
if (missingConfig().length) console.error('[jira] Missing ' + missingConfig().join(', ') + ' — tools will explain how to set them.');
