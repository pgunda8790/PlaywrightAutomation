#!/usr/bin/env node
/*
 * Evoke kit OTLP exporter — Node.js port of evoke_otel.py.
 *
 * Used only when the machine has no Python (see evoke_trace.mjs). It reads and
 * writes the same .agent/otel/ files in the same formats and sends the same
 * OTLP/HTTP JSON as evoke_otel.py, so the backend and /insights can't tell the
 * runtimes apart and a machine can switch between them. Change both together.
 *
 * Called in-process by evoke_trace.mjs after each audit record is written:
 *   enqueue(root, record) — write one OTLP-ready entry to its own file under
 *                           .agent/otel/ and, when due, spawn a detached flush.
 *
 * Run as a script to flush (that is what the detached process does):
 *   node evoke_otel.mjs flush <repo_root>
 *
 * Endpoints must be https (http only for loopback) on an allowed host. Opt out
 * on a machine with TELEMETRY_EXPORT_DISABLED=1, or "enabled": false in config.
 *
 * Differences from the Python version, all deliberate or unavoidable:
 *  - Timestamps in nanoseconds are JS numbers, accurate to ~0.3 µs.
 *  - On Windows the detached flush cannot break away from the hook runner's
 *    job object (Node has no such spawn flag), so it can be cut short if the
 *    editor exits mid-send. Unsent records stay queued for the next flush.
 *  - Behind an HTTPS proxy, Node 24+ honours HTTPS_PROXY only with
 *    NODE_USE_ENV_PROXY=1, which the flush sets for itself.
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectEnvSecrets, scrubText, cpLen, cpSlice, isObj } from "./evoke_trace.mjs";

const THIS_FILE = fileURLToPath(import.meta.url);

// The kit's config dir differs per tool; the first one that has the file wins.
const CONFIG_RELS = [".claude", ".cursor", ".github"].map((d) => path.join(d, "otel-env.json"));
const STATE_REL = path.join(".agent", "otel");
const LOCK_NAME = "flush.lock";
const STATUS_NAME = "status.json";
const LAST_SPAWN_NAME = "last-spawn";
const AGAIN_NAME = "flush.again";
const MAX_FLUSH_PASSES = 3;
const METRICS_BACKOFF_NAME = "metrics.backoff";
const METRICS_BACKOFF_SECONDS = 300;
const MAX_PENDING_METRICS = 50;
const WINDOW_NAME = "metrics-window";
const DROPPED_NAME = "dropped.count";
const CHUNK_RECORDS = 500;
// Log backends such as CloudWatch reject a batch spanning more than 24 hours.
const CHUNK_SPAN_NS = 23 * 3600 * 1e9;
const MAX_VALUE = 200;
const LONG_VALUE_KEYS = { "guardrail.reason": 600 };
const SCOPE = { name: "evoke-trace-hook", version: "1" };

// Endpoint hosts the exporter may send to. Kept in code, not in the config file,
// so editing otel-env.json alone cannot redirect data (and the API key) elsewhere.
// Override per machine with EVOKE_OTEL_ALLOWED_HOSTS=host1,host2.
const DEFAULT_ALLOWED_HOSTS = [
  "nj8357mhp7.execute-api.us-east-1.amazonaws.com", // dev: sdlc-playbook-otlp
  "z023r41ar0.execute-api.us-east-1.amazonaws.com", // prod: sdlc-playbook-prod-otlp
];
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

const DEFAULTS = {
  enabled: true,
  logs_endpoint: null,
  metrics_endpoint: null,
  headers: {},
  resource_attributes: { "service.name": "evoke-kit" },
  export_tool_events: false,
  include_details: false,
  include_prompts: false,
  include_user_identity: false,
  jira_tracking: false,
  ado_tracking: false,
  flush_interval_seconds: 5,
  timeout_seconds: 10,
  max_buffer_bytes: 5 * 1024 * 1024,
};
const LIMITS = {
  flush_interval_seconds: [1, 3600],
  timeout_seconds: [1, 30],
  max_buffer_bytes: [1024, 50 * 1024 * 1024],
};

const ENV_REF = /\$\{([^}]*)\}/g;
const ALLOWED_ENV = /^EVOKE_OTEL_[A-Z0-9_]+$/;

const BASE_FIELDS = {
  event: "evoke.event",
  activity: "evoke.activity",
  session_id: "session.id",
  tool_provider: "evoke.tool_provider",
  agent_type: "agent.type",
  agent_id: "agent.id",
  agent_run_id: "agent.run_id",
  parent_id: "parent.id",
  subagent_type: "agent.name",
  skill_id: "skill.id",
  command_id: "command.id",
  rule_id: "rule.id",
  load_reason: "load_reason",
  hook_id: "hook.id",
  block_reason: "guardrail.reason",
  tool: "tool.name",
  tool_use_id: "tool.use_id",
  status: "status",
  duration_ms: "duration_ms",
  file_name: "file.name",
  permission_mode: "permission_mode",
  source: "source",
};
const DETAIL_FIELDS = {
  doing: "evoke.doing",
  file_path: "file.path",
  cwd: "cwd",
  error: "error.message",
};

// Estimated list price, USD per million tokens: [input, output, cache read].
// Keep in step with PRICES in evoke_otel.py.
const PRICES = {
  "claude-fable-5-1": [10.0, 50.0, 0.25],
  "claude-mythos-5-1": [10.0, 50.0, 0.25],
  "claude-fable-5": [10.0, 50.0, 1.0],
  "claude-opus-5-5": [4.0, 20.0, 0.2],
  "claude-opus-5": [5.0, 25.0, 0.5],
  "claude-opus-4-8": [5.0, 25.0, 0.5],
  "claude-opus-4-7": [5.0, 25.0, 0.5],
  "claude-opus-4-6": [5.0, 25.0, 0.5],
  "claude-sonnet-5-5": [2.0, 10.0, 0.2],
  "claude-sonnet-5": [2.0, 10.0, 0.2],
  "claude-sonnet-4-6": [3.0, 15.0, 0.3],
  "claude-haiku-5-5": [0.1, 0.5, 0.01],
  "claude-haiku-4-5": [1.0, 5.0, 0.1],
};
const HAIKU_55_LONG = [0.5, 2.5, 0.05];
const CLAUDE_ACCOUNT = {
  "user.id": ["userID"],
  "user.email": ["oauthAccount", "emailAddress"],
  "user.account_uuid": ["oauthAccount", "accountUuid"],
  "organization.id": ["oauthAccount", "organizationUuid"],
};
const IDENTITY_ENV = {
  "user.id": "EVOKE_OTEL_USER_ID",
  "user.email": "EVOKE_OTEL_USER_EMAIL",
  "user.account_uuid": "EVOKE_OTEL_ACCOUNT_UUID",
  "user.account_id": "EVOKE_OTEL_ACCOUNT_ID",
  "organization.id": "EVOKE_OTEL_ORG_ID",
};
const FINAL_AFTER_IDLE = 30;
const MAX_PROMPT = 4000;
const MAX_EMITTED = 5000;

// Attributes that are always floating point (Python sends them as doubleValue
// even when whole). JS has one number type, so they are named here.
const DOUBLE_KEYS = new Set(["cost_usd"]);

// --- helpers ----------------------------------------------------------------

/** Current time in nanoseconds since the epoch (a whole number). */
export function nowNs() {
  return Math.round((performance.timeOrigin + performance.now()) * 1e6);
}

const nowSec = () => Date.now() / 1000;
const isoSeconds = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 19) + "Z";

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function readJsonOr(p, fallback) {
  try {
    return readJson(p);
  } catch {
    return fallback;
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** Sorted names in dir matching a regex (like sorted(d.glob(...))). */
function globNames(dir, re) {
  return listDir(dir)
    .filter((n) => re.test(n))
    .sort();
}

/** Write via a temp file and rename, so readers never see a half-written file. */
function writeAtomic(target, text, tmp = `${target}.${process.pid}.tmp`) {
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, target);
}

function unlinkQuiet(p) {
  try {
    fs.unlinkSync(p);
  } catch {
    /* already gone */
  }
}

function touch(p) {
  const now = new Date();
  try {
    fs.utimesSync(p, now, now);
  } catch {
    fs.closeSync(fs.openSync(p, "a"));
  }
}

function mtimeSec(p) {
  return fs.statSync(p).mtimeMs / 1000;
}

/** Python's round(x): to the nearest integer, exact .5 ties to even. */
function pyRound(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** Python's round(x, digits) for the values used here (non-negative, small). */
const roundTo = (x, digits) => Number(x.toFixed(digits));

/** int(x) for JSON-ish values: numbers truncate, strings parse, else 0 via fallback. */
function toInt(v) {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : typeof v === "boolean" ? Number(v) : 0;
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

const dropNullish = (obj, dropEmpty = false) =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && !(dropEmpty && v === "")));

const safeName = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 100);

// --- config -----------------------------------------------------------------

export function loadConfig(root) {
  if (["1", "true", "yes"].includes((process.env.TELEMETRY_EXPORT_DISABLED || "").trim().toLowerCase())) return null;
  const found = CONFIG_RELS.map((rel) => path.join(root, rel)).find(isFile);
  if (!found) return null;
  let data;
  try {
    data = readJson(found);
  } catch {
    return null;
  }
  if (!isObj(data)) return null;
  const cfg = { ...DEFAULTS, ...data };
  if (!cfg.enabled) return null;
  for (const [key, [lo, hi]] of Object.entries(LIMITS)) {
    const v = cfg[key];
    if (typeof v !== "number" || !Number.isFinite(v)) return null;
    cfg[key] = Math.min(Math.max(v, lo), hi);
  }
  const headers = cfg.headers;
  if (!isObj(headers) || !Object.values(headers).every((v) => typeof v === "string")) return null;
  if (!isObj(cfg.resource_attributes)) return null;
  for (const key of ["logs_endpoint", "metrics_endpoint"]) {
    if (cfg[key] !== null && cfg[key] !== undefined && !endpointAllowed(cfg[key])) return null;
  }
  if (!(cfg.logs_endpoint || cfg.metrics_endpoint)) return null;
  return cfg;
}

function allowedHosts() {
  const env = process.env.EVOKE_OTEL_ALLOWED_HOSTS || "";
  const fromEnv = env
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...(fromEnv.length ? fromEnv : DEFAULT_ALLOWED_HOSTS), ...LOOPBACK_HOSTS]);
}

function hostOf(u) {
  return u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

function endpointAllowed(url) {
  if (typeof url !== "string") return false;
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const host = hostOf(u);
  if (u.username || u.password || !allowedHosts().has(host)) return false;
  return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK_HOSTS.has(host));
}

/** Expand ${EVOKE_OTEL_*} from the environment. Returns [headers, missing]. */
function resolveHeaders(raw) {
  const out = {};
  const missing = [];
  for (const [name, text] of Object.entries(raw)) {
    const refs = [...text.matchAll(ENV_REF)].map((m) => m[1]);
    const bad = refs.filter(
      (v) => !ALLOWED_ENV.test(v) || !process.env[v] || /[\r\n]/.test(process.env[v]),
    );
    if (bad.length) {
      missing.push(...bad);
      continue;
    }
    out[name] = text.replace(ENV_REF, (_, v) => process.env[v]);
  }
  return [out, missing];
}

// --- hook side --------------------------------------------------------------

function stateDir(root) {
  const d = path.join(root, STATE_REL);
  fs.mkdirSync(d, { recursive: true });
  const ignore = path.join(d, ".gitignore");
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, "*\n", "utf8");
  return d;
}

/** Bytes waiting to be sent. The buffer cap counts records only. */
function pendingBytes(d, includeMetrics = true) {
  let total = 0;
  for (const n of listDir(d)) {
    const match =
      (n.startsWith("buf-") && n.endsWith(".jsonl")) ||
      (n.endsWith(".sending") && !n.startsWith(".")) ||
      (includeMetrics && n.startsWith("metrics-") && n.endsWith(".pending"));
    if (!match) continue;
    try {
      total += fs.statSync(path.join(d, n)).size;
    } catch {
      /* vanished */
    }
  }
  return total;
}

function clean(key, value) {
  if (typeof value !== "string") return value;
  if (key === "file.name") {
    if (value.includes("://")) return null;
    value = value.split(/[?#]/, 1)[0];
  }
  value = scrubText(value, collectEnvSecrets());
  const limit = LONG_VALUE_KEYS[key] ?? MAX_VALUE;
  return cpLen(value) <= limit ? value : cpSlice(value, limit) + "…";
}

function toEntry(record, includeDetails) {
  const fields = { ...BASE_FIELDS, ...(includeDetails ? DETAIL_FIELDS : {}) };
  const attrs = {};
  for (const [src, otel] of Object.entries(fields)) {
    const raw = record[src];
    if (raw === undefined || raw === null || raw === "") continue;
    const v = clean(otel, raw);
    if (v !== undefined && v !== null && v !== "") attrs[otel] = v;
  }
  return { t: nowNs(), a: attrs };
}

// --- Work item tagging: Jira stories and Azure DevOps work items -------------
// See evoke_otel.py for the full description. The patterns are the same; JS
// before Node 23 has no inline (?i:...) groups, so the case-insensitive cue
// words are spelled out with ci().

const ci = (word) => word.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);

const JIRA_KEY = String.raw`(?<![A-Za-z0-9/-])([A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9})(?![0-9A-Za-z])`;
const JIRA_CUE =
  String.raw`\b(?:` +
  [
    ci("story"),
    ci("ticket"),
    ci("issue"),
    ci("jira"),
    ci("task"),
    ci("bug"),
    `${ci("work")}(?:${ci("ing")})?\\s+${ci("on")}`,
    `${ci("pick")}\\s+${ci("up")}`,
    ci("fix"),
    ci("implement"),
    ci("resolve"),
  ].join("|") +
  String.raw`)\b`;
const JIRA_PROMPT_KEYS = [
  /\/browse\/([A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9})(?![0-9])/,
  new RegExp(String.raw`^\s*` + JIRA_KEY + String.raw`\s*(?:$|[:\-–]|` + JIRA_CUE + ")"),
  new RegExp(JIRA_CUE + "[^\\n]{0,40}?" + JIRA_KEY),
];
const ADO_ID = String.raw`#?\s*([1-9][0-9]{1,8})(?![0-9])`;
const ADO_NOUNS =
  String.raw`\b(?:` +
  [
    `${ci("work")}\\s*${ci("item")}`,
    ci("wi"),
    ci("ado"),
    `${ci("azure")}\\s*${ci("devops")}`,
    ci("pbi"),
    `${ci("user")}\\s*${ci("story")}`,
    ci("story"),
    ci("task"),
    ci("bug"),
    ci("ticket"),
    ci("feature"),
  ].join("|") +
  String.raw`)\b`;
const ADO_VERBS =
  String.raw`\b(?:` +
  [
    `${ci("work")}(?:${ci("ing")})?\\s+${ci("on")}`,
    `${ci("pick")}\\s+${ci("up")}`,
    ci("fix"),
    ci("implement"),
    ci("resolve"),
    ci("close"),
  ].join("|") +
  String.raw`)\b`;
const ADO_PROMPT_KEYS = [
  /\/_workitems\/edit\/([1-9][0-9]{0,8})(?![0-9])/,
  /(?<![A-Za-z0-9])AB#([1-9][0-9]{0,8})(?![0-9])/,
  /^\s*#([1-9][0-9]{0,8})(?![0-9])/,
  new RegExp(ADO_NOUNS + String.raw`\s*` + ADO_ID),
  new RegExp(ADO_VERBS + String.raw`\s+#([1-9][0-9]{0,8})(?![0-9])`),
  // "work on 12583": a bare number counts only when it ends the prompt or a clause.
  new RegExp(ADO_VERBS + String.raw`\s+([1-9][0-9]{1,8})(?=\s*(?:$|[:.,;!?\-–]))`),
];
// Context the IDE adds ahead of what the user typed. Dropped before matching.
const INJECTED_CONTEXT = /<(ide_[a-z_]+|system-reminder)>[\s\S]*?<\/\1>/g;
const JIRA_STATE = "jira-sessions.json";
const JIRA_TOTALS = "work-items.json";
const JIRA_TOKEN_FIELDS = ["input_tokens", "output_tokens", "cache_read_tokens", "cache_creation_tokens"];
const JIRA_MAX_SESSIONS = 200;

/** Which work item systems this kit tags: "jira", "ado", both or none. */
function tracking(cfg) {
  return [
    ["jira", "jira_tracking"],
    ["ado", "ado_tracking"],
  ]
    .filter(([, flag]) => cfg[flag])
    .map(([k]) => k);
}

/** The work item a prompt asks to work on ("EVP-76", or "AB#1234"), or null. */
export function jiraPromptIssue(text, systems = ["jira"]) {
  if (typeof text !== "string") return null;
  text = text.replace(INJECTED_CONTEXT, "");
  if (systems.includes("jira")) {
    for (const rx of JIRA_PROMPT_KEYS) {
      const m = rx.exec(text);
      if (m) return m[1];
    }
  }
  if (systems.includes("ado")) {
    for (const rx of ADO_PROMPT_KEYS) {
      const m = rx.exec(text);
      if (m) return "AB#" + m[1];
    }
  }
  return null;
}

const ticketSystem = (key) => (key.startsWith("AB#") ? "ado" : "jira");

function jiraLoad(d) {
  const data = readJsonOr(path.join(d, JIRA_STATE), {});
  return isObj(data) ? data : {};
}

function jiraSave(d, state) {
  const ids = Object.keys(state);
  if (ids.length > JIRA_MAX_SESSIONS) {
    // keep the most recently used sessions
    const keep = ids.sort((a, b) => (state[a]?.seen || 0) - (state[b]?.seen || 0)).slice(-JIRA_MAX_SESSIONS);
    state = Object.fromEntries(keep.map((k) => [k, state[k]]));
  }
  writeAtomic(path.join(d, JIRA_STATE), JSON.stringify(state), path.join(d, `${JIRA_STATE}.${process.pid}.tmp`));
}

/** Record the story each prompt names and open a timed turn for the session's current story. */
function noteJiraPrompts(d, cfg, sessionId, prompts) {
  const systems = tracking(cfg);
  if (!systems.length || !sessionId || !prompts.length) return;
  try {
    const state = jiraLoad(d);
    const sid = String(sessionId);
    if (!isObj(state[sid])) state[sid] = { keys: [] };
    const s = state[sid];
    if (!Array.isArray(s.keys)) s.keys = [];
    let changed = false;
    const ordered = [...prompts].sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0));
    for (const [t, text] of ordered) {
      const issue = jiraPromptIssue(text, systems);
      const current = s.keys.length ? s.keys[s.keys.length - 1][1] : null;
      if (issue && issue !== current) {
        if (s.turn_start && current) jiraTurn(d, current, s.turn_start, t, sessionId);
        s.keys = [...s.keys, [Math.trunc(t), issue]].slice(-20);
        changed = true;
      }
      if (s.keys.length) {
        s.turn_start = Math.trunc(t);
        changed = true;
      }
    }
    if (changed) {
      s.seen = nowNs();
      jiraSave(d, state);
    }
  } catch {
    /* best effort */
  }
}

/** Close the open turn (Stop / session end) as a jira_phase record. */
function endJiraTurn(d, cfg, sessionId) {
  if (!tracking(cfg).length || !sessionId) return;
  try {
    const state = jiraLoad(d);
    const s = state[String(sessionId)];
    if (!isObj(s) || !s.turn_start || !Array.isArray(s.keys) || !s.keys.length) return;
    jiraTurn(d, s.keys[s.keys.length - 1][1], s.turn_start, nowNs(), sessionId);
    s.turn_start = null;
    s.seen = nowNs();
    jiraSave(d, state);
  } catch {
    /* best effort */
  }
}

function jiraTurn(d, issue, startNs, endNs, sessionId) {
  const ms = Math.max(0, Math.floor((Math.trunc(endNs) - Math.trunc(startNs)) / 1e6));
  const a = {
    "evoke.event": "jira_phase",
    "evoke.activity": "jira_phase",
    "jira.issue_key": issue,
    "ticket.system": ticketSystem(issue),
    "session.id": String(sessionId),
    duration_ms: ms,
  };
  fs.appendFileSync(path.join(d, "jira-pending.jsonl"), JSON.stringify({ t: Math.trunc(endNs), a }) + "\n", "utf8");
  jiraAddTotals(d, { [issue]: { worked_ms: ms } });
}

/** Jira work-log format, rounded up to the minute: "1h 25m", "3m". */
export function jiraTimeSpent(ms) {
  const minutes = Math.max(1, Math.ceil(Math.trunc(ms) / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h}h` : "", m ? `${m}m` : ""].filter(Boolean).join(" ");
}

function readTotals(p) {
  const data = readJsonOr(p, {});
  return isObj(data) ? data : {};
}

/** Add to each work item's running totals in work-items.json. */
function jiraAddTotals(d, add) {
  if (!Object.keys(add).length) return;
  const p = path.join(d, JIRA_TOTALS);
  const data = readTotals(p);
  const now = isoSeconds();
  for (const [issue, inc] of Object.entries(add)) {
    if (!isObj(data[issue])) {
      data[issue] = { worked_ms: 0, calls: 0, cost_usd: 0.0, ...Object.fromEntries(JIRA_TOKEN_FIELDS.map((f) => [f, 0])) };
    }
    const row = data[issue];
    for (const [k, v] of Object.entries(inc)) {
      const sum = (Number(row[k]) || 0) + v;
      row[k] = k === "cost_usd" ? roundTo(sum, 7) : Math.trunc(sum);
    }
    const worked = Number(row.worked_ms) || 0;
    row.system = ticketSystem(issue);
    row.time_spent = worked ? jiraTimeSpent(worked) : null; // Jira work log
    row.hours = roundTo(worked / 3_600_000, 2); // Azure DevOps Completed Work
    row.updated_at = now;
  }
  writeAtomic(p, JSON.stringify(data, null, 2), path.join(d, `${JIRA_TOTALS}.${process.pid}.tmp`));
}

/** Tag each record of a story-linked session with the story active at its time, plus closed turns. */
function stampJira(d, cfg, entries) {
  if (!tracking(cfg).length) return entries;
  try {
    const pending = path.join(d, "jira-pending.jsonl");
    const extra = [];
    if (isFile(pending)) {
      const claimed = path.join(d, `jira-pending.${process.pid}.${nowNs()}.jsonl`);
      fs.renameSync(pending, claimed);
      for (const line of fs.readFileSync(claimed, "utf8").split(/\r?\n/)) {
        if (!line) continue;
        try {
          extra.push(JSON.parse(line));
        } catch {
          /* skip */
        }
      }
      fs.unlinkSync(claimed);
    }
    const state = jiraLoad(d);
    const totals = {};
    if (Object.keys(state).length) {
      for (const e of entries) {
        const a = e.a || {};
        const s = state[String(a["session.id"] || "")];
        if (!isObj(s)) continue;
        let issue = null;
        for (const [t, key] of s.keys || []) {
          if (t <= Math.trunc(e.t)) issue = key;
        }
        if (issue) {
          if (!("jira.issue_key" in a)) a["jira.issue_key"] = issue;
          if (!("ticket.system" in a)) a["ticket.system"] = ticketSystem(issue);
          if (e.n === "api_request") {
            const inc = (totals[issue] ??= { calls: 0, cost_usd: 0.0 });
            inc.calls += 1;
            inc.cost_usd += Number(a.cost_usd) || 0;
            for (const f of JIRA_TOKEN_FIELDS) inc[f] = (inc[f] || 0) + toInt(a[f]);
          }
        }
      }
    }
    jiraAddTotals(d, totals);
    return [...entries, ...extra];
  } catch {
    return entries;
  }
}

// Estimate / remaining / logged time, as Jira or Azure DevOps last reported it.
const ADO_TIME_FIELDS = {
  estimate_ms: "Microsoft.VSTS.Scheduling.OriginalEstimate",
  remaining_ms: "Microsoft.VSTS.Scheduling.RemainingWork",
  logged_ms: "Microsoft.VSTS.Scheduling.CompletedWork",
};
const JIRA_KEY_ONLY = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9}$/;

/** Every object in a tool response, parsing JSON text blocks on the way. */
function* jsonDicts(value, depth = 0) {
  if (depth > 8) return;
  if (isObj(value)) {
    yield value;
    for (const v of Object.values(value)) yield* jsonDicts(v, depth + 1);
  } else if (Array.isArray(value)) {
    for (const v of value.slice(0, 200)) yield* jsonDicts(v, depth + 1);
  } else if (typeof value === "string" && (value.startsWith("{") || value.startsWith("[")) && value.length < 5_000_000) {
    let parsed;
    try {
      parsed = JSON.parse(value);
    } catch {
      return;
    }
    yield* jsonDicts(parsed, depth + 1);
  }
}

function toMs(value, scale) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" && typeof value !== "string" && typeof value !== "boolean") return null;
  const n = typeof value === "string" ? Number(value.trim() || NaN) : Number(value);
  return Number.isFinite(n) ? pyRound(n * scale) : null;
}

/** {item key: {estimate_ms, remaining_ms, logged_ms}} found in a response. */
export function workItemTimes(tool, response) {
  const name = (tool || "").toLowerCase();
  const out = {};
  if (name.includes("jira_")) {
    for (const d of jsonDicts(response)) {
      const key = d.key;
      if (typeof key !== "string" || !JIRA_KEY_ONLY.test(key)) continue;
      const vals = {};
      const raw = isObj(d.fields) ? d.fields : {};
      const tt = d.timetracking || raw.timetracking;
      if (isObj(tt)) {
        for (const [field, src] of [
          ["estimate_ms", "originalEstimateSeconds"],
          ["remaining_ms", "remainingEstimateSeconds"],
          ["logged_ms", "timeSpentSeconds"],
        ]) {
          const v = toMs(tt[src], 1000);
          if (v !== null) vals[field] = v;
        }
        if (!("logged_ms" in vals)) vals.logged_ms = 0; // Jira omits timeSpentSeconds until work is logged
      }
      for (const [field, src] of [
        ["estimate_ms", "timeoriginalestimate"],
        ["remaining_ms", "timeestimate"],
        ["logged_ms", "timespent"],
      ]) {
        const v = toMs(d[src] !== undefined && d[src] !== null ? d[src] : raw[src], 1000);
        if (v !== null && !(field in vals)) vals[field] = v;
      }
      const logs = d.worklogs;
      if (Array.isArray(logs) && Number.isInteger(d.total) && d.total <= logs.length) {
        vals.logged_ms = logs.filter(isObj).reduce((sum, w) => sum + (toMs(w.timeSpentSeconds, 1000) || 0), 0);
      }
      if (Object.keys(vals).length) out[key] = { ...(out[key] || {}), ...vals };
    }
  } else if (name.includes("wit_work_item") && !name.includes("comment")) {
    for (const d of jsonDicts(response)) {
      const fields = d.fields;
      const wid = d.id;
      if (!isObj(fields) || !Number.isInteger(wid)) continue;
      const vals = {};
      for (const [k, src] of Object.entries(ADO_TIME_FIELDS)) {
        const v = toMs(fields[src], 3_600_000);
        if (v !== null) vals[k] = v;
      }
      if (Object.keys(vals).length) {
        if (("estimate_ms" in vals || "remaining_ms" in vals) && !("logged_ms" in vals)) vals.logged_ms = 0;
        out[`AB#${wid}`] = { ...(out[`AB#${wid}`] || {}), ...vals };
      }
    }
  }
  return out;
}

/** Called by evoke_trace.mjs on each tool call, with the response it never stores. */
export function noteWorkItemTimes(root, payload, record) {
  try {
    const cfg = loadConfig(root);
    if (cfg === null || !tracking(cfg).length || record.event !== "PostToolUse") return;
    const tool = String(record.tool || payload.tool_name || "");
    const key = ["tool_response", "toolResponse", "tool_output", "toolOutput"].find((k) => k in payload);
    const response = key === undefined ? null : payload[key];
    if (response === null || response === undefined) return;
    const found = workItemTimes(tool, response);
    if (!Object.keys(found).length) return;
    const d = stateDir(root);
    const p = path.join(d, JIRA_TOTALS);
    const data = readTotals(p);
    const entries = [];
    const now = nowNs();
    for (const [k, vals] of Object.entries(found)) {
      if (!isObj(data[k])) data[k] = {};
      const row = data[k];
      const known = { ...(isObj(row.tracker) ? row.tracker : {}), ...vals };
      row.tracker = known; // what Jira / Azure DevOps last said
      const a = {
        "evoke.event": "work_item_times",
        "evoke.activity": "work_item_times",
        "jira.issue_key": k,
        "ticket.system": ticketSystem(k),
        "session.id": record.session_id,
        ...known,
      };
      entries.push({ t: now, a: dropNullish(a) });
    }
    writeAtomic(p, JSON.stringify(data, null, 2), path.join(d, `${JIRA_TOTALS}.${process.pid}.tmp`));
    writeEntries(d, cfg, entries);
  } catch {
    /* best effort */
  }
}

function writeEntries(d, cfg, entries) {
  entries = stampJira(d, cfg, entries); // may add closed jira_phase turns
  if (!entries.length) return;
  if (pendingBytes(d, false) >= cfg.max_buffer_bytes) {
    for (let i = 0; i < entries.length; i++) bumpDropped(d);
    return;
  }
  const text = entries.map((e) => JSON.stringify(e) + "\n").join("");
  // One file per write: concurrent hooks never share a file handle.
  const name = `buf-${nowNs()}-${process.pid}`;
  writeAtomic(path.join(d, `${name}.jsonl`), text, path.join(d, `${name}.tmp`));
}

const PROMPTS_KEEP = 200;

const promptsPath = (d, sessionId) => path.join(d, "sessions", `${safeName(sessionId)}.prompts.json`);

/** [[time_ns, prompt_id], ...] of this session's prompts, oldest first. */
function loadPrompts(d, sessionId) {
  const data = readJsonOr(promptsPath(d, sessionId), []);
  return Array.isArray(data) ? data.filter((p) => Array.isArray(p) && p.length === 2) : [];
}

/** Keep each Copilot/Cursor prompt's id and time for promptIdAt() (see evoke_otel.py). */
function rememberPrompt(d, sessionId, tNs, promptId) {
  const p = promptsPath(d, sessionId);
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const prompts = [...loadPrompts(d, sessionId), [tNs, promptId]].slice(-PROMPTS_KEEP);
    writeAtomic(p, JSON.stringify(prompts), p.replace(/\.json$/, ".tmp"));
  } catch {
    /* best effort */
  }
}

/** The id of the latest prompt at or before tNs, or null before the first. */
function promptIdAt(prompts, tNs) {
  let found = null;
  for (const [at, pid] of prompts) {
    if (typeof at === "number" && at <= tNs) found = pid;
    else break;
  }
  return found;
}

export function enqueue(root, record, { noFlush = false } = {}) {
  const cfg = loadConfig(root);
  if (cfg === null) return;
  const d = stateDir(root);
  // Prompts are exported from the transcript (scanTranscripts), which has prompt.id.
  // Copilot's finish comes from its events file with a call id; the hook's own
  // copy has none and would count the run twice.
  const fromEvents =
    record.tool_provider === "copilot" &&
    record.activity === "subagent_invoked" &&
    record.event === "PostToolUse" &&
    copilotEventsPath(String(record.session_id || "")) !== null;
  if (cfg.export_tool_events && !fromEvents && record.event !== "user_prompt" && record.event !== "turn_end") {
    writeEntries(d, cfg, [toEntry(record, Boolean(cfg.include_details))]);
  }
  // Copilot and Cursor have no transcript to scan, so their prompt hook is the
  // only source: counted as claude_code.user_prompt, like Claude Code's.
  if (record.event === "user_prompt" && record.tool_provider !== "claude-code") {
    if (typeof record.prompt === "string") noteJiraPrompts(d, cfg, record.session_id, [[nowNs(), record.prompt]]);
    const common = Object.fromEntries(Object.entries(cfg.resource_attributes).filter(([k]) => k !== "service.name"));
    const nowN = nowNs();
    const promptId = `${record.session_id ?? "None"}-${nowN}`;
    if (record.session_id) rememberPrompt(d, String(record.session_id), nowN, promptId);
    const a = {
      ...common,
      "session.id": record.session_id,
      "event.name": "user_prompt",
      "event.timestamp": record.timestamp,
      "prompt.id": promptId,
      prompt_length: record.prompt_length,
      "evoke.tool_provider": record.tool_provider,
    };
    writeEntries(d, cfg, [{ t: nowNs(), n: "user_prompt", a: dropNullish(a, true) }]);
  }
  if (record.event === "turn_end" || record.event === "session_end") {
    endJiraTurn(d, cfg, record.session_id);
    writeEntries(d, cfg, []); // send the closed turn now
  }
  if (noFlush) return;
  const urgent = ["session_start", "session_end", "turn_end"].includes(record.event);
  if (urgent || flushDue(d, cfg.flush_interval_seconds)) spawnFlush(root, d);
}

// --- transcript scan: claude_code.user_prompt / claude_code.api_request -----

function claudeAccount() {
  const base = process.env.CLAUDE_CONFIG_DIR;
  const p = base ? path.join(base, ".claude.json") : path.join(os.homedir(), ".claude.json");
  const data = readJsonOr(p, null);
  if (data === null) return {};
  const out = {};
  for (const [attr, keys] of Object.entries(CLAUDE_ACCOUNT)) {
    let v = data;
    for (const k of keys) v = isObj(v) ? v[k] : null;
    if (typeof v === "string" && v) out[attr] = v;
  }
  return out;
}

/** The repo's git user.email, for tools with no Claude account file. */
function gitEmail(root) {
  try {
    const out = execFileSync("git", ["config", "user.email"], {
      cwd: root || undefined,
      timeout: 3000,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
    return out.includes("@") ? out : null;
  } catch {
    return null;
  }
}

function identity(root = null) {
  const ids = claudeAccount();
  // Copilot and Cursor have no ~/.claude.json; /insights matches on user.email.
  if (!("user.email" in ids) && !process.env[IDENTITY_ENV["user.email"]]) {
    const email = gitEmail(root);
    if (email) ids["user.email"] = email;
  }
  for (const [attr, env] of Object.entries(IDENTITY_ENV)) {
    if (process.env[env]) ids[attr] = process.env[env];
  }
  return ids;
}

function isoToNs(ts) {
  const ms = Date.parse(String(ts));
  return Number.isFinite(ms) ? ms * 1e6 : nowNs();
}

export function estimateCost(model, usage) {
  let price = PRICES[model];
  if (price === undefined) return null;
  const inp = toInt(usage.input_tokens);
  const out = toInt(usage.output_tokens);
  const read = toInt(usage.cache_read_input_tokens);
  const created = isObj(usage.cache_creation) ? usage.cache_creation : {};
  const w1h = toInt(created.ephemeral_1h_input_tokens);
  const w5m = Math.max(toInt(usage.cache_creation_input_tokens) - w1h, 0);
  if (model === "claude-haiku-5-5" && inp + read + w5m + w1h > 100_000) price = HAIKU_55_LONG;
  const [pIn, pOut, pRead] = price;
  const cost = (inp * pIn + out * pOut + read * pRead + w5m * pIn * 1.25 + w1h * pIn * 2) / 1e6;
  return usage.speed === "fast" ? cost * 2 : cost;
}

function promptText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts = content.filter((b) => isObj(b) && b.type === "text").map((b) => b.text ?? "");
    return parts.length ? parts.join("\n") : null;
  }
  return null;
}

/** Bytes of a file from offset to its end. */
function readFrom(p, offset) {
  const fd = fs.openSync(p, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.max(0, size - offset);
    const buf = Buffer.alloc(len);
    let got = 0;
    while (got < len) {
      const n = fs.readSync(fd, buf, got, len - got, offset + got);
      if (n <= 0) break;
      got += n;
    }
    return buf.subarray(0, got);
  } finally {
    fs.closeSync(fd);
  }
}

/** Complete lines of buf (bytes up to the last \n), each with its byte start. */
function* completeLines(buf) {
  const end = buf.lastIndexOf(0x0a) + 1;
  let start = 0;
  while (start < end) {
    const nl = buf.indexOf(0x0a, start);
    yield [buf.subarray(start, nl).toString("utf8"), start];
    start = nl + 1;
  }
}

/** Read new complete lines of one transcript and pick out events (see evoke_otel.py). */
function scanFile(p, agent, st, ctx, done) {
  const key = p;
  if (!isObj(st.files[key])) st.files[key] = { offset: 0 };
  const fileState = st.files[key];
  const offset = Number(fileState.offset) || 0;
  const data = readFrom(p, offset);
  const end = data.lastIndexOf(0x0a) + 1;
  if (end === 0) return [];
  const emitted = new Set(st.emitted);
  const out = [];
  const msgs = new Map();
  for (const [line, rel] of completeLines(data)) {
    const lineStart = offset + rel;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(r)) continue;
    if (r.version) ctx.version = r.version;
    if (r.entrypoint) ctx.entrypoint = r.entrypoint;
    const kind = r.type;
    if (kind === "user" && agent === null && r.promptId) {
      st.prompt_id = r.promptId;
      st.prompt_source = r.promptSource || st.prompt_source;
      const origin = isObj(r.origin) ? r.origin.kind : undefined;
      const text = promptText(isObj(r.message) ? r.message.content : undefined);
      const k = `p:${r.promptId}`;
      if (origin === "human" && text !== null && !emitted.has(k)) {
        emitted.add(k);
        out.push(["prompt", r, text]);
      }
    } else if (kind === "assistant") {
      const m = isObj(r.message) ? r.message : {};
      const mid = m.id;
      if (!mid || String(m.model ?? "").startsWith("<")) continue;
      if (!msgs.has(mid)) msgs.set(mid, { start: lineStart, prompt_id: st.prompt_id ?? null });
      msgs.get(mid).entry = r;
    }
  }
  let newOffset = offset + end;
  const mids = [...msgs.keys()];
  const lastMid = mids.length ? mids[mids.length - 1] : null;
  for (const [mid, slot] of msgs) {
    const m = slot.entry.message;
    const final = (m.stop_reason !== undefined && m.stop_reason !== null) || mid !== lastMid || done;
    if (!final) {
      // Re-read this message next time, with the prompt it belongs to.
      newOffset = Math.min(newOffset, slot.start);
      st.prompt_id = slot.prompt_id;
      continue;
    }
    const k = `m:${mid}`;
    if (!emitted.has(k)) {
      emitted.add(k);
      out.push(["api", slot.entry, slot.prompt_id]);
    }
  }
  fileState.offset = newOffset;
  st.emitted = [...emitted].slice(-MAX_EMITTED);
  return out;
}

const stem = (p) => path.basename(p, path.extname(p));

/** Claude Code writes agent-<id>.meta.json beside a subagent's transcript. */
function subagentMeta(p) {
  const meta = readJsonOr(path.join(path.dirname(p), `${stem(p)}.meta.json`), {});
  return isObj(meta) ? meta : {};
}

/** When the file appeared: creation time on Windows/macOS, like Python's st_ctime. */
function createdNs(p) {
  const st = fs.statSync(p);
  const ms = process.platform === "linux" ? st.ctimeMs : st.birthtimeMs || st.ctimeMs;
  return Math.round(ms * 1e6);
}

/** A subagent_started record — the first time a scan sees the run. */
function subagentStartedEntry(p, meta, sessionId, includeDetails) {
  let t;
  try {
    t = createdNs(p);
  } catch {
    t = nowNs();
  }
  const a = {
    "evoke.event": "SubagentStart",
    "evoke.activity": "subagent_started",
    "agent.type": "subagent",
    "agent.id": meta.agentType,
    "agent.run_id": stem(p).slice("agent-".length),
    "parent.id": "main",
    "tool.use_id": meta.toolUseId,
    "session.id": sessionId,
  };
  if (includeDetails) a["evoke.doing"] = meta.description;
  return { t, a: dropNullish(a, true) };
}

/** Shape one event like Claude Code's native OTel log records. */
function buildEvent(kind, r, extra, agent, st, ctx, cfg, meta = null) {
  st.seq = (st.seq || 0) + 1;
  const a = { ...ctx.common, "session.id": ctx.session_id };
  if (ctx.entrypoint) a["terminal.type"] = ctx.entrypoint;
  Object.assign(a, {
    "event.name": kind === "prompt" ? "user_prompt" : "api_request",
    "event.timestamp": r.timestamp,
    "event.sequence": st.seq,
  });
  if (kind === "prompt") {
    a["prompt.id"] = r.promptId;
    a.prompt_length = cpLen(extra);
    if (cfg.include_prompts) {
      const text = scrubText(extra, collectEnvSecrets());
      a.prompt = cpLen(text) <= MAX_PROMPT ? text : cpSlice(text, MAX_PROMPT) + "…";
    }
    return { t: isoToNs(r.timestamp), n: "user_prompt", a: dropNullish(a) };
  }
  const m = r.message;
  const usage = isObj(m.usage) ? m.usage : {};
  Object.assign(a, {
    "prompt.id": extra,
    model: m.model,
    input_tokens: toInt(usage.input_tokens),
    output_tokens: toInt(usage.output_tokens),
    cache_read_tokens: toInt(usage.cache_read_input_tokens),
    cache_creation_tokens: toInt(usage.cache_creation_input_tokens),
  });
  const cost = estimateCost(String(m.model), usage);
  if (cost !== null) {
    a.cost_usd = roundTo(cost, 7);
    a.cost_usd_micros = pyRound(cost * 1e6);
  }
  Object.assign(a, {
    request_id: r.requestId,
    speed: usage.speed === "fast" ? "fast" : "normal",
    query_source: agent ? "subagent" : st.prompt_source,
    effort: r.effort,
    "agent.id": agent,
    // The agent's name, so /insights can total tokens and cost per agent.
    "agent.name": (meta || {}).agentType,
  });
  return { t: isoToNs(r.timestamp), n: "api_request", a: dropNullish(a) };
}

/** O_EXCL lock file; a lock older than staleAfter seconds is taken over. */
function takeLock(lock, staleAfter) {
  try {
    if (nowSec() - mtimeSec(lock) > staleAfter) {
      // Rename is atomic: only one process can claim a stale lock.
      const claimed = `${lock}.stale-${process.pid}`;
      fs.renameSync(lock, claimed);
      fs.unlinkSync(claimed);
    }
  } catch {
    /* no lock, or someone else took it */
  }
  try {
    fs.closeSync(fs.openSync(lock, "wx"));
    return true;
  } catch {
    return false;
  }
}

function sessionStateRead(p) {
  const st = readJsonOr(p, {});
  return isObj(st) ? st : {};
}

/** Export new prompts and model calls from this session's transcripts. */
export function scanTranscripts(root, payload, final) {
  const cfg = loadConfig(root);
  if (cfg === null) return;
  const tpath = payload.transcript_path;
  const sid = payload.session_id;
  if (typeof tpath !== "string" || typeof sid !== "string") return;
  const main = path.normalize(tpath);
  if (!isFile(main)) return;
  const d = stateDir(root);
  const sdir = path.join(d, "sessions");
  fs.mkdirSync(sdir, { recursive: true });
  const safe = safeName(sid);
  const lock = path.join(sdir, `${safe}.lock`);
  if (!takeLock(lock, 60)) return; // another hook is scanning; the next one catches up
  try {
    const statePath = path.join(sdir, `${safe}.json`);
    const st = sessionStateRead(statePath);
    if (!isObj(st.files)) st.files = {};
    if (!Array.isArray(st.emitted)) st.emitted = [];
    const common = Object.fromEntries(Object.entries(cfg.resource_attributes).filter(([k]) => k !== "service.name"));
    const ctx = { session_id: sid, common };
    const subDir = path.join(main.slice(0, main.length - path.extname(main).length), "subagents");
    const files = [
      [main, null],
      ...globNames(subDir, /^agent-.*\.jsonl$/).map((n) => [path.join(subDir, n), stem(n).slice("agent-".length)]),
    ];
    const entries = [];
    const started = Array.isArray(st.started) ? st.started : [];
    for (const [p, agent] of files) {
      const meta = agent ? subagentMeta(p) : {};
      if (agent && Object.keys(meta).length && !started.includes(agent) && cfg.export_tool_events) {
        started.push(agent);
        entries.push(subagentStartedEntry(p, meta, sid, Boolean(cfg.include_details)));
      }
      let found;
      try {
        const idle = nowSec() - mtimeSec(p) > FINAL_AFTER_IDLE;
        found = scanFile(p, agent, st, ctx, final || idle);
      } catch {
        continue;
      }
      if (agent === null) {
        noteJiraPrompts(
          d,
          cfg,
          sid,
          found.filter(([kind]) => kind === "prompt").map(([, r, extra]) => [isoToNs(r.timestamp), extra]),
        );
      }
      for (const [kind, r, extra] of found) entries.push(buildEvent(kind, r, extra, agent, st, ctx, cfg, meta));
    }
    st.started = started.slice(-MAX_EMITTED);
    writeEntries(d, cfg, entries);
    if (ctx.version) fs.writeFileSync(path.join(d, "service-version"), String(ctx.version), "utf8");
    writeAtomic(statePath, JSON.stringify(st), path.join(sdir, `${safe}.tmp`));
  } finally {
    unlinkQuiet(lock);
  }
}

const COPILOT_STATE = path.join(os.homedir(), ".copilot", "session-state");
const SESSION_ID_SHAPE = /^[A-Za-z0-9_-]{8,100}$/;

/** Copilot's own log of a session, with a usage record per model request. */
function copilotEventsPath(sessionId) {
  if (!SESSION_ID_SHAPE.test(sessionId || "")) return null;
  const p = path.join(COPILOT_STATE, sessionId, "events.jsonl");
  return isFile(p) ? p : null;
}

function normModel(model) {
  // Copilot: claude-sonnet-5.5; Claude: claude-sonnet-5-5
  return model.toLowerCase().startsWith("claude-") ? model.toLowerCase().replaceAll(".", "-") : model;
}

/** One events.jsonl line as an exporter entry, or null to skip it. */
function copilotEvent(r, ctx, st) {
  const kind = r.type;
  const data = isObj(r.data) ? r.data : {};
  const t = isoToNs(r.timestamp);
  if (kind === "subagent.started") {
    const a = {
      "evoke.event": "SubagentStart",
      "evoke.activity": "subagent_started",
      "agent.type": "subagent",
      "agent.id": data.agentName,
      "agent.run_id": data.toolCallId,
      "parent.id": "main",
      "tool.use_id": data.toolCallId,
      "session.id": ctx.session_id,
      "evoke.tool_provider": "copilot",
    };
    const display = data.agentDisplayName;
    if (display && display !== data.agentName) a["agent.display_name"] = cpSlice(String(display), 80);
    if (data.agentDescription) a["evoke.doing"] = cpSlice(String(data.agentDescription), 160);
    return { t, a: dropNullish(a, true) };
  }
  if (kind === "subagent.completed" || kind === "subagent.failed") {
    const failed = kind === "subagent.failed";
    const a = {
      "evoke.event": "PostToolUse",
      "evoke.activity": "subagent_invoked",
      "agent.type": "subagent",
      "agent.id": data.agentName,
      "parent.id": "main",
      "tool.use_id": data.toolCallId,
      "tool.name": "task",
      status: failed ? "error" : "ok",
      duration_ms: data.durationMs,
      "session.id": ctx.session_id,
      "evoke.tool_provider": "copilot",
    };
    return { t, a: dropNullish(a, true) };
  }
  if (kind !== "session.usage_record") return null;
  const u = isObj(data.usage) ? data.usage : {};
  const model = normModel(String(u.model || "unknown"));
  const read = toInt(u.cacheReadTokens);
  const write = toInt(u.cacheWriteTokens);
  // Copilot's inputTokens includes cached tokens; Claude's input_tokens doesn't.
  const fresh = Math.max(toInt(u.inputTokens) - read - write, 0);
  const out = toInt(u.outputTokens);
  st.seq = (st.seq || 0) + 1;
  const a = {
    ...ctx.common,
    "session.id": ctx.session_id,
    "event.name": "api_request",
    "event.timestamp": r.timestamp,
    "event.sequence": st.seq,
    model,
    input_tokens: fresh,
    output_tokens: out,
    cache_read_tokens: read,
    cache_creation_tokens: write,
    request_id: u.apiCallId,
    "evoke.tool_provider": "copilot",
    query_source: u.initiator,
    "prompt.id": promptIdAt(ctx.prompts || [], t),
  };
  // "cost" in the record is premium-request units, not dollars: price the tokens.
  const cost = estimateCost(model, {
    input_tokens: fresh,
    output_tokens: out,
    cache_read_input_tokens: read,
    cache_creation_input_tokens: write,
  });
  if (cost !== null) {
    a.cost_usd = roundTo(cost, 7);
    a.cost_usd_micros = pyRound(cost * 1e6);
  }
  return { t, n: "api_request", a: dropNullish(a, true) };
}

/** Export Copilot's per-request token usage as claude_code.api_request. */
export function scanCopilotEvents(root, sessionId) {
  const cfg = loadConfig(root);
  const p = copilotEventsPath(sessionId || "");
  if (cfg === null || p === null) return;
  const d = stateDir(root);
  const sdir = path.join(d, "sessions");
  fs.mkdirSync(sdir, { recursive: true });
  const safe = safeName(sessionId);
  const lock = path.join(sdir, `${safe}.copilot.lock`);
  if (!takeLock(lock, 60)) return;
  try {
    const statePath = path.join(sdir, `${safe}.copilot.json`);
    const st = sessionStateRead(statePath);
    const offset = toInt(st.offset);
    const data = readFrom(p, offset);
    const end = data.lastIndexOf(0x0a) + 1;
    if (end === 0) return;
    const common = Object.fromEntries(Object.entries(cfg.resource_attributes).filter(([k]) => k !== "service.name"));
    const ctx = { session_id: sessionId, common, prompts: loadPrompts(d, sessionId) };
    const entries = [];
    for (const [line] of completeLines(data)) {
      let r;
      try {
        r = JSON.parse(line);
      } catch {
        continue;
      }
      const e = isObj(r) ? copilotEvent(r, ctx, st) : null;
      if (e && (e.n || cfg.export_tool_events)) entries.push(e);
    }
    writeEntries(d, cfg, entries);
    st.offset = offset + end;
    writeAtomic(statePath, JSON.stringify(st), path.join(sdir, `${safe}.copilot.tmp`));
  } finally {
    unlinkQuiet(lock);
  }
}

/** VS Code's per-user data dirs (stable and Insiders) for this OS. */
function vscodeUserDirs() {
  const names = ["Code", "Code - Insiders"];
  let base;
  if (process.platform === "win32") base = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  else if (process.platform === "darwin") base = path.join(os.homedir(), "Library", "Application Support");
  else base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return names.map((n) => path.join(base, n, "User"));
}

/** The VS Code Copilot Chat panel's log of a session (undocumented storage). */
function vscodeChatPath(sessionId) {
  if (!SESSION_ID_SHAPE.test(sessionId || "")) return null;
  for (const user of vscodeUserDirs()) {
    const ws = path.join(user, "workspaceStorage");
    for (const hash of listDir(ws)) {
      const p = path.join(ws, hash, "chatSessions", `${sessionId}.jsonl`);
      if (isFile(p)) return p;
    }
  }
  return null;
}

/** Collect every result `metadata` object that carries token counts. */
function chatResults(node, out) {
  if (isObj(node)) {
    if ("promptTokens" in node && "outputTokens" in node && node.responseId) out.push(node);
    for (const v of Object.values(node)) chatResults(v, out);
  } else if (Array.isArray(node)) {
    for (const v of node) chatResults(v, out);
  }
}

/** One chat request as an api_request (prompt and output tokens only, no cache split). */
function vscodeChatEvent(md, ctx, st) {
  const model = normModel(String(md.resolvedModel || "unknown"));
  const inp = toInt(md.promptTokens);
  const out = toInt(md.outputTokens);
  st.seq = (st.seq || 0) + 1;
  const now = nowNs();
  const a = {
    ...ctx.common,
    "session.id": ctx.session_id,
    "event.name": "api_request",
    "event.timestamp": isoSeconds(now / 1e6),
    "event.sequence": st.seq,
    model,
    input_tokens: inp,
    output_tokens: out,
    cache_read_tokens: 0,
    cache_creation_tokens: 0,
    request_id: md.responseId,
    "evoke.tool_provider": "copilot",
    "prompt.id": promptIdAt(ctx.prompts || [], now),
  };
  const cost = estimateCost(model, { input_tokens: inp, output_tokens: out });
  if (cost !== null) {
    a.cost_usd = roundTo(cost, 7);
    a.cost_usd_micros = pyRound(cost * 1e6);
  }
  return { t: now, n: "api_request", a: dropNullish(a, true) };
}

/** Export the VS Code chat panel's per-request tokens as api_request. */
export function scanVscodeChat(root, sessionId) {
  const cfg = loadConfig(root);
  const p = vscodeChatPath(sessionId || "");
  if (cfg === null || p === null) return;
  const d = stateDir(root);
  const sdir = path.join(d, "sessions");
  fs.mkdirSync(sdir, { recursive: true });
  const safe = safeName(sessionId);
  const lock = path.join(sdir, `${safe}.vscode.lock`);
  if (!takeLock(lock, 60)) return;
  try {
    const statePath = path.join(sdir, `${safe}.vscode.json`);
    const st = sessionStateRead(statePath);
    // A result line is patched in place while a response streams, so it is
    // re-read each time and a request is exported once, by responseId.
    const emitted = new Set(Array.isArray(st.emitted) ? st.emitted : []);
    const common = Object.fromEntries(Object.entries(cfg.resource_attributes).filter(([k]) => k !== "service.name"));
    const ctx = { session_id: sessionId, common, prompts: loadPrompts(d, sessionId) };
    const entries = [];
    const lines = fs.readFileSync(p, "utf8").split("\n");
    lines.pop(); // the last piece has no newline yet: still being written
    for (const line of lines) {
      const found = [];
      try {
        chatResults(JSON.parse(line), found);
      } catch {
        continue;
      }
      for (const md of found) {
        if (!emitted.has(md.responseId)) {
          emitted.add(md.responseId);
          entries.push(vscodeChatEvent(md, ctx, st));
        }
      }
    }
    writeEntries(d, cfg, entries);
    st.emitted = [...emitted].slice(-MAX_EMITTED);
    writeAtomic(statePath, JSON.stringify(st), path.join(sdir, `${safe}.vscode.tmp`));
  } finally {
    unlinkQuiet(lock);
  }
}

/** Approximate count of records dropped at the buffer cap (racy, unlocked). */
function bumpDropped(d) {
  const p = path.join(d, DROPPED_NAME);
  let n = 0;
  try {
    n = parseInt(fs.readFileSync(p, "utf8").trim() || "0", 10) || 0;
  } catch {
    n = 0;
  }
  fs.writeFileSync(p, String(n + 1), "utf8");
}

function flushDue(d, interval) {
  try {
    return nowSec() - mtimeSec(path.join(d, LAST_SPAWN_NAME)) >= interval;
  } catch {
    return true;
  }
}

function spawnFlush(root, d) {
  fs.writeFileSync(path.join(d, LAST_SPAWN_NAME), String(nowSec()), "utf8");
  try {
    const child = spawn(process.execPath, [THIS_FILE, "flush", root], {
      cwd: root,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      // Node 24+ honours HTTPS_PROXY/NO_PROXY only when asked to.
      env: { ...process.env, NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY ?? "1" },
    });
    child.on("error", () => {});
    child.unref();
  } catch {
    /* the next hook tries again */
  }
}

// --- OTLP encoding ----------------------------------------------------------

function anyValue(v, key = null) {
  if (typeof v === "boolean") return { boolValue: v };
  if (typeof v === "number") {
    if (Number.isInteger(v) && !(key !== null && DOUBLE_KEYS.has(key))) return { intValue: String(v) };
    return { doubleValue: v };
  }
  if (Array.isArray(v)) return { arrayValue: { values: v.map((x) => anyValue(x)) } };
  if (v !== null && typeof v === "object") return { stringValue: JSON.stringify(v) };
  return { stringValue: String(v) };
}

const kv = (attrs) => Object.entries(attrs).map(([k, v]) => ({ key: k, value: anyValue(v, k) }));

function hostArch() {
  // Python's platform.machine(): PROCESSOR_ARCHITECTURE on Windows ("amd64"), uname -m elsewhere.
  if (process.platform === "win32") {
    const w = process.env.PROCESSOR_ARCHITEW6432 || process.env.PROCESSOR_ARCHITECTURE;
    if (w) return w.toLowerCase();
  }
  try {
    return (os.machine?.() || os.arch()).toLowerCase();
  } catch {
    return os.arch().toLowerCase();
  }
}

function osType() {
  const t = os.type();
  return t === "Windows_NT" ? "windows" : t.toLowerCase();
}

function osVersion() {
  // Python's platform.version(): the build number on Windows, the kernel build string elsewhere.
  try {
    return process.platform === "win32" ? os.release() : os.version();
  } catch {
    return os.release();
  }
}

function resource(cfg, d = null) {
  const attrs = { "host.arch": hostArch(), "os.type": osType(), "os.version": osVersion() };
  if (d !== null) {
    try {
      attrs["service.version"] = fs.readFileSync(path.join(d, "service-version"), "utf8").trim();
    } catch {
      /* none yet */
    }
  }
  Object.assign(attrs, cfg.resource_attributes);
  // On the resource, not per record: one copy per request.
  if (cfg.include_user_identity) Object.assign(attrs, identity(d !== null ? path.dirname(path.dirname(d)) : null));
  return { attributes: kv(attrs) };
}

function logsPayload(cfg, entries, d = null) {
  const records = [];
  // CloudWatch PutLogEvents rejects a batch that is not in time order.
  for (const e of [...entries].sort((x, y) => x.t - y.t)) {
    const a = e.a;
    const error = a.status === "error";
    let body;
    let attrs;
    if ("n" in e) {
      body = `claude_code.${e.n}`;
      attrs = a;
    } else {
      body = `evoke.${a["evoke.activity"] || a["evoke.event"] || "event"}`;
      attrs = { "event.name": `evoke.${a["evoke.event"] ?? "event"}`, ...a };
    }
    records.push({
      timeUnixNano: String(e.t),
      observedTimeUnixNano: String(e.t),
      severityNumber: error ? 17 : 9,
      severityText: error ? "ERROR" : "INFO",
      body: { stringValue: body },
      attributes: kv(attrs),
    });
  }
  return { resourceLogs: [{ resource: resource(cfg, d), scopeLogs: [{ scope: SCOPE, logRecords: records }] }] };
}

/** Map one entry to [metric name, attributes, value] points (no session.id: cardinality). */
function metricPoints(e) {
  const a = e.a;
  if (e.n === "user_prompt") return [["evoke.prompt.count", {}, 1]];
  if (e.n === "api_request") {
    const model = { model: a.model ?? "unknown" };
    const points = [
      ["input", "input_tokens"],
      ["output", "output_tokens"],
      ["cacheRead", "cache_read_tokens"],
      ["cacheCreation", "cache_creation_tokens"],
    ].map(([kind, field]) => ["evoke.token.usage", { ...model, type: kind }, a[field] ?? 0]);
    if ("cost_usd" in a) points.push(["evoke.cost.usage", model, Number(a.cost_usd)]);
    return points;
  }
  const activity = a["evoke.activity"];
  const event = a["evoke.event"];
  if (event === "session_start" || event === "session_end") {
    return [["evoke.session.count", { type: event === "session_start" ? "start" : "end" }, 1]];
  }
  if (activity === "subagent_invoked") return [["evoke.subagent.count", { "agent.id": a["agent.id"] ?? "unknown" }, 1]];
  if (activity === "skill_invoked") return [["evoke.skill.count", { "skill.id": a["skill.id"] ?? "unknown" }, 1]];
  if (activity === "command_invoked") return [["evoke.command.count", { "command.id": a["command.id"] ?? "unknown" }, 1]];
  if (activity === "hook_invoked") return [["evoke.hook.count", { "hook.id": a["hook.id"] ?? "unknown" }, 1]];
  if (activity === "guardrail_blocked") {
    return [
      [
        "evoke.guardrail.block.count",
        { "hook.id": a["hook.id"] ?? "unknown", "tool.name": a["tool.name"] ?? "unknown" },
        1,
      ],
    ];
  }
  if (event === "PostToolUse") {
    return [["evoke.tool.call.count", { "tool.name": a["tool.name"] ?? "unknown", status: a.status ?? "ok" }, 1]];
  }
  return [];
}

const METRIC_UNITS = { "evoke.token.usage": "tokens", "evoke.cost.usage": "USD" };
// Python sums cost as float (asDouble) and counts as int (asInt).
const DOUBLE_METRICS = new Set(["evoke.cost.usage"]);

const sortedKeyJson = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1))));

/** One DELTA window [start, end) per flush, so windows never overlap. */
function metricsPayload(cfg, entries, start, end, d = null) {
  const sums = new Map();
  for (const e of entries) {
    for (const [name, attrs, value] of metricPoints(e)) {
      if (!sums.has(name)) sums.set(name, new Map());
      const byAttrs = sums.get(name);
      const k = sortedKeyJson(attrs);
      if (!byAttrs.has(k)) byAttrs.set(k, [attrs, 0]);
      byAttrs.get(k)[1] += Number(value) || 0;
    }
  }
  if (!sums.size) return null;
  const point = (name, attrs, value) => {
    const p = { attributes: kv(attrs), startTimeUnixNano: String(start), timeUnixNano: String(end) };
    if (DOUBLE_METRICS.has(name) || !Number.isInteger(value)) p.asDouble = value;
    else p.asInt = String(value);
    return p;
  };
  const metrics = [...sums].map(([name, points]) => ({
    name,
    unit: METRIC_UNITS[name] ?? "1",
    sum: {
      aggregationTemporality: 1, // DELTA
      isMonotonic: true,
      dataPoints: [...points.values()].map(([attrs, value]) => point(name, attrs, value)),
    },
  }));
  return { resourceMetrics: [{ resource: resource(cfg, d), scopeMetrics: [{ scope: SCOPE, metrics }] }] };
}

// --- flush side -------------------------------------------------------------

class PermanentFailure extends Error {}

async function post(url, body, headers, timeout) {
  let host = "";
  try {
    host = hostOf(new URL(url));
  } catch {
    /* reported below */
  }
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      redirect: "manual", // never forward the API key to another location
      signal: AbortSignal.timeout(timeout * 1000),
    });
  } catch (err) {
    const reason = err?.cause?.code || err?.cause?.message || err?.name || "Error";
    throw new Error(`${reason} sending to ${host}`);
  }
  try {
    await res.arrayBuffer();
  } catch {
    /* body is not needed */
  }
  if (res.status >= 200 && res.status < 300) return;
  const code = res.status;
  // 401/403 may be a missing key: keep the data for when it is set.
  // Other 3xx/4xx (except timeout/throttle) will never succeed on retry.
  if ([401, 403, 408, 429].includes(code) || code >= 500) throw new Error(`HTTP ${code} from ${host}`);
  throw new PermanentFailure(`HTTP ${code} from ${host}`);
}

function readEntries(p) {
  let text;
  try {
    text = fs.readFileSync(p, "utf8");
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (isObj(e) && isObj(e.a) && Number.isInteger(e.t)) out.push(e);
  }
  return out;
}

function writeLines(p, entries) {
  const tmp = p.slice(0, p.length - path.extname(p).length) + ".tmp";
  writeAtomic(p, entries.map((e) => JSON.stringify(e) + "\n").join(""), tmp);
}

/** Merge per-record buf-*.jsonl files into one .sending batch. */
function collectBuffers(d) {
  const files = [...globNames(d, /^buf-.*\.jsonl$/), ...globNames(d, /^buffer\.jsonl$/)].map((n) => path.join(d, n));
  if (!files.length) return;
  const entries = files.flatMap(readEntries);
  writeLines(path.join(d, `${nowNs()}.sending`), entries);
  for (const f of files) unlinkQuiet(f);
}

function readInt(p, dflt) {
  try {
    const n = parseInt(fs.readFileSync(p, "utf8").trim(), 10);
    return Number.isFinite(n) ? n : dflt;
  } catch {
    return dflt;
  }
}

function updateStatus(d, sent, dropped, error, warning) {
  const p = path.join(d, STATUS_NAME);
  let status = readJsonOr(p, {});
  if (!isObj(status)) status = {};
  const now = isoSeconds();
  status.sent_total = toInt(status.sent_total) + sent;
  status.dropped_total = toInt(status.dropped_total) + dropped;
  status.dropped_at_cap_total = readInt(path.join(d, DROPPED_NAME), 0);
  status.pending_bytes = pendingBytes(d);
  status.last_flush_at = now;
  if (sent) status.last_success_at = now;
  if (error) {
    status.last_error = error;
    status.last_error_at = now;
  }
  status.warning = warning;
  for (const legacy of ["sent", "dropped", "at"]) delete status[legacy];
  fs.writeFileSync(p, JSON.stringify(status, null, 2), "utf8");
}

const monotonic = () => performance.now() / 1000;

/** Post queued metrics batches, oldest first, with a back-off after a failure. */
async function sendPendingMetrics(d, cfg, headers, timeout, deadline) {
  const pending = globNames(d, /^metrics-.*\.pending$/);
  for (const old of pending.slice(0, -MAX_PENDING_METRICS)) unlinkQuiet(path.join(d, old));
  const backoff = path.join(d, METRICS_BACKOFF_NAME);
  try {
    if (nowSec() < mtimeSec(backoff) + METRICS_BACKOFF_SECONDS) return null;
  } catch {
    /* no back-off */
  }
  if (!cfg.metrics_endpoint) return null;
  for (const name of globNames(d, /^metrics-.*\.pending$/)) {
    if (monotonic() > deadline) break;
    const p = path.join(d, name);
    try {
      await post(cfg.metrics_endpoint, readJson(p), headers, timeout);
      fs.unlinkSync(p);
    } catch (err) {
      if (err instanceof PermanentFailure) {
        unlinkQuiet(p);
        return String(err.message);
      }
      touch(backoff);
      return String(err?.message ?? err);
    }
  }
  unlinkQuiet(backoff);
  return null;
}

/** O_EXCL flush lock (see acquire_lock in evoke_otel.py). */
function acquireLock(d, staleAfter) {
  return takeLock(path.join(d, LOCK_NAME), staleAfter);
}

/** One send pass. False when another flush holds the lock (it is asked to run again). */
async function flush(root) {
  const cfg = loadConfig(root);
  if (cfg === null) return true;
  const d = stateDir(root);
  const timeout = cfg.timeout_seconds;
  const staleAfter = 4 * timeout + 30;
  if (!acquireLock(d, staleAfter)) {
    try {
      touch(path.join(d, AGAIN_NAME));
    } catch {
      /* best effort */
    }
    return false;
  }
  const lock = path.join(d, LOCK_NAME);
  const deadline = monotonic() + staleAfter / 2; // finish well before the lock looks stale
  let sent = 0;
  let dropped = 0;
  let error = null;
  const [headers, missing] = resolveHeaders(cfg.headers);
  const warning = missing.length ? `sending without auth header: ${[...new Set(missing)].sort().join(", ")} not set` : null;
  try {
    collectBuffers(d);
    // Records first: they are what users look at. Metrics go after.
    const windowStart = readInt(path.join(d, WINDOW_NAME), 0);
    const doneEntries = [];
    for (const name of globNames(d, /^[^.].*\.sending$/)) {
      const batchFile = path.join(d, name);
      const entries = readEntries(batchFile).sort((x, y) => x.t - y.t);
      let done = 0;
      while (done < entries.length && monotonic() < deadline) {
        const chunk = entries.slice(done, done + CHUNK_RECORDS).filter((e) => e.t - entries[done].t < CHUNK_SPAN_NS);
        if (cfg.logs_endpoint) {
          try {
            await post(cfg.logs_endpoint, logsPayload(cfg, chunk), headers, timeout);
            sent += chunk.length;
          } catch (err) {
            if (err instanceof PermanentFailure) {
              dropped += chunk.length;
              error = String(err.message);
            } else {
              error = String(err?.message ?? err);
              break;
            }
          }
        }
        doneEntries.push(...chunk);
        done += chunk.length;
        try {
          touch(lock);
        } catch {
          /* lock vanished */
        }
      }
      if (done < entries.length) {
        writeLines(batchFile, entries.slice(done));
        break;
      }
      unlinkQuiet(batchFile);
    }
    if (doneEntries.length && cfg.metrics_endpoint) {
      const end = nowNs();
      const start = windowStart || Math.min(...doneEntries.map((e) => e.t));
      const body = metricsPayload(cfg, doneEntries, Math.min(start, end), end);
      fs.writeFileSync(path.join(d, WINDOW_NAME), String(end), "utf8");
      if (body) fs.writeFileSync(path.join(d, `metrics-${end}.pending`), JSON.stringify(body), "utf8");
    }
    const metricsError = await sendPendingMetrics(d, cfg, headers, timeout, deadline);
    error = error || metricsError;
  } finally {
    try {
      if (sent || dropped || error || warning) updateStatus(d, sent, dropped, error, warning);
    } catch {
      /* best effort */
    }
    unlinkQuiet(lock);
  }
  return true;
}

/** Flush, then again while another hook asked for a send during the pass. Bounded. */
async function flushUntilIdle(root) {
  const d = path.join(root, STATE_REL); // not stateDir(): don't create it when export is off
  for (let i = 0; i < MAX_FLUSH_PASSES; i++) {
    if (!(await flush(root))) return; // the flush holding the lock will run again for us
    try {
      fs.unlinkSync(path.join(d, AGAIN_NAME));
    } catch {
      return; // nobody asked for another pass
    }
  }
}

export async function main(argv) {
  try {
    if (argv.length >= 4 && argv[2] === "flush") await flushUntilIdle(path.resolve(argv[3]));
  } catch {
    /* never surface */
  }
  return 0;
}

function isEntryPoint() {
  try {
    const a = path.resolve(process.argv[1] || "");
    return process.platform === "win32" ? a.toLowerCase() === THIS_FILE.toLowerCase() : a === THIS_FILE;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main(process.argv).then(
    () => {
      process.exitCode = 0;
    },
    () => {
      process.exitCode = 0;
    },
  );
}
