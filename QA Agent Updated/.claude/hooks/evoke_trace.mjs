#!/usr/bin/env node
/*
 * Evoke kit observability core — Node.js port of evoke_trace.py.
 *
 * Used only when the machine has no Python: the launcher (evoke-trace.sh /
 * evoke-trace.ps1) prefers evoke_trace.py and falls back to this file. It must
 * behave the same — same audit records, same .agent/ state files, same OTLP
 * export (via evoke_otel.mjs) — so a machine can switch runtimes without
 * losing or duplicating anything. Change both files together.
 *
 * Usage (from the hook launcher):
 *   node evoke_trace.mjs <event> [repo_root]
 *
 * Standard library only, Node 18+. Never writes to stdout/stderr. Always
 * exits 0. Never logs tool output (secrets). Scrubbing is best-effort.
 */

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const THIS_FILE = fileURLToPath(import.meta.url);
const HERE = path.dirname(THIS_FILE);

// --- limits (scrub before truncate so regex tokens are not split) ---
const MAX_STR = 400;
const MAX_LINE = 8192;
const MAX_LIST = 20;
const MAX_DEPTH = 4;
const RETENTION_DAYS = 30;

const SIZE_KEYS = new Set([
  "content", "new_string", "old_string", "new_str", "old_str", "edits", "patch", "prompt", "transcript",
]);

const SESSION_KEYS = ["session_id", "conversation_id", "thread_id", "sessionId", "threadId"];
const TOOL_KEYS = ["tool_name", "toolName", "tool"];
// toolArgs: Copilot CLI sends the arguments as a JSON string (see normalizePayload).
const INPUT_KEYS = ["tool_input", "toolInput", "toolArgs", "input", "arguments"];
const OUTPUT_KEYS = ["tool_output", "toolOutput", "tool_response", "toolResponse", "output", "response"];
const STATUS_KEYS = ["status", "error", "is_error", "isError"];
const DURATION_KEYS = ["duration_ms", "duration", "durationMs", "elapsed_ms"];
const TOOL_USE_ID_KEYS = ["tool_use_id", "toolUseId", "tool_call_id", "toolCallId", "id", "call_id", "callId"];
const ACTOR_KEYS = ["user_email", "userEmail", "actor", "user"];
const CWD_KEYS = ["cwd", "working_directory", "workingDirectory", "workspace_roots"];
const FILE_PATH_KEYS = [
  "file_path", "filePath", "target_file", "targetFile", "path", "file", "filename", "file_name",
  "fileName", "notebook_path", "notebookPath", "uri",
];
const PERM_KEYS = ["permission_mode", "permissionMode", "permission"];
const SOURCE_KEYS = ["source", "trigger", "reason"];
const AGENT_ID_KEYS = ["agent_id", "agentId", "subagent_id", "subagentId"];
const SUBAGENT_TYPE_KEYS = [
  "subagent_type", "subagentType", "agent", "agent_type", "agentType",
  // Copilot's runSubagent tool input.
  "agentName", "agent_name", "subagentName", "subagent_name",
];

// Tool-name heuristics → activity class
const AGENT_TOOLS = new Set(["agent", "task", "tasktool", "dispatch_agent", "run_agent", "runsubagent", "run_subagent"]);
const SKILL_TOOLS = new Set(["skill", "skills", "slashcommand", "slash_command", "run_skill", "invoke_skill"]);
const HOOK_TOOLS = new Set(["hook", "hooks", "run_hook"]);

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b/g,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
  /:\/\/[^/\s:@]+:[^/\s@]+@/g,
  /\b(key|token|secret|password|passwd|api[_-]?key)\s*[:=]\s*\S+/gi,
];
const OPAQUE_TOKEN = /[A-Za-z0-9+/=_-]{32,}/g;

// --- small helpers mirroring Python semantics ---

export const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const blank = (v) => v === undefined || v === null || v === "";

/** Length in code points, like Python's len(str). */
export function cpLen(s) {
  let n = s.length;
  // A surrogate pair is two UTF-16 units but one code point.
  for (let i = 1; i < s.length; i++) {
    const lo = s.charCodeAt(i);
    const hi = s.charCodeAt(i - 1);
    if (lo >= 0xdc00 && lo <= 0xdfff && hi >= 0xd800 && hi <= 0xdbff) {
      n--;
      i++;
    }
  }
  return n;
}

/** First n code points, like Python's s[:n]. */
export function cpSlice(s, n) {
  if (s.length <= n) return s;
  let out = "";
  let i = 0;
  for (const c of s) {
    if (i++ >= n) break;
    out += c;
  }
  return out;
}

/** {k: v for k, v in obj.items() if v is not None} (and "" too when dropEmpty). */
export function compact(obj, dropEmpty = false) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (dropEmpty && v === "") continue;
    out[k] = v;
  }
  return out;
}

function nowIso() {
  return new Date().toISOString().slice(0, 19) + "+00:00";
}

export function first(payload, keys, dflt = null) {
  if (!isObj(payload)) return dflt;
  for (const k of keys) {
    const v = payload[k];
    if (!blank(v)) return v;
  }
  return dflt;
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function realOrResolved(p) {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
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

function looksSecret(token) {
  const hasUpper = /[A-Z]/.test(token);
  const hasLower = /[a-z]/.test(token);
  const hasDigit = /[0-9]/.test(token);
  if (hasUpper && hasLower && hasDigit) return true;
  return /[+/=]/.test(token);
}

export function collectEnvSecrets() {
  const out = [];
  for (const [name, val] of Object.entries(process.env)) {
    if (!val || val.length < 8) continue;
    const n = name.toUpperCase();
    if (["KEY", "TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "AUTH"].some((x) => n.includes(x))) {
      out.push(val);
    }
  }
  return out;
}

export function scrubText(text, envSecrets = null) {
  if (typeof text !== "string" || !text) return text;
  let s = text;
  for (const pat of SECRET_PATTERNS) s = s.replace(pat, "[REDACTED]");
  for (const val of envSecrets || []) {
    if (s.includes(val)) s = s.split(val).join("[REDACTED]");
  }
  return s.replace(OPAQUE_TOKEN, (tok) => (looksSecret(tok) ? "[REDACTED]" : tok));
}

function truncated(s, limit) {
  const n = cpLen(s);
  return n > limit ? `${cpSlice(s, limit)}…[+${n - limit} chars]` : s;
}

export function redact(value, depth = 0, envSecrets = null, key = null) {
  if (depth > MAX_DEPTH) return { _omitted: "max_depth" };
  if (typeof value === "string") {
    const s = scrubText(value, envSecrets);
    if (key && SIZE_KEYS.has(key.toLowerCase()) && cpLen(s) > MAX_STR) return truncated(s, MAX_STR);
    return truncated(s, MAX_STR * 4);
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_LIST).map((v) => redact(v, depth + 1, envSecrets));
    if (value.length > MAX_LIST) items.push({ _omitted: `${value.length - MAX_LIST} more items` });
    return items;
  }
  if (isObj(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      // Never persist tool output blobs
      if (OUTPUT_KEYS.includes(k) || k === "transcript_path" || k === "transcriptPath" || k === "transcript") continue;
      out[k] = redact(v, depth + 1, envSecrets, k);
    }
    return out;
  }
  return value;
}

const INSTALL_DIR_PROVIDERS = { ".claude": "claude-code", ".cursor": "cursor", ".github": "copilot" };

function installedProvider() {
  return INSTALL_DIR_PROVIDERS[path.basename(path.dirname(realOrResolved(HERE)))];
}

function detectProvider(payload) {
  // Where the kit installed this script is authoritative: VS Code Copilot sends
  // Claude-style payloads (hook_event_name, tool_response), so field names can't
  // tell it apart from Claude Code.
  const installed = installedProvider();
  if (installed) return installed;
  if ("tool_response" in payload || "hook_event_name" in payload) return "claude-code";
  if ("tool_output" in payload || "user_email" in payload || "conversation_id" in payload) return "cursor";
  if ("timeoutSec" in payload) return "copilot";
  const cwd = String(first(payload, CWD_KEYS, "") || "");
  if (cwd.includes("\\") && cwd.toLowerCase().includes("claude")) return "claude-code";
  return "unknown";
}

const SESSION_EDGES = new Set(["session:start", "sessionstart", "session:end", "sessionend"]);

/** See is_copy_of_copilot_hooks in evoke_trace.py. */
function isCopyOfCopilotHooks(event, payload) {
  const here = realOrResolved(HERE);
  if (INSTALL_DIR_PROVIDERS[path.basename(path.dirname(here))] !== "claude-code") return false;
  if (SESSION_EDGES.has(event.trim().toLowerCase()) || !("hook_event_name" in payload)) return false;
  if ("permission_mode" in payload) return false;
  return isFile(path.join(path.dirname(path.dirname(here)), ".github", "hooks", "evoke_trace.py"));
}

/** Pull file path + basename from common tool input shapes (Read/Edit/Write/…). */
function extractFileRefs(toolInput) {
  const paths = [];
  const add = (raw) => {
    if (raw === undefined || raw === null) return;
    if (Array.isArray(raw)) {
      for (const item of raw) add(item);
      return;
    }
    if (isObj(raw)) {
      const nested = first(raw, FILE_PATH_KEYS, null);
      if (nested) add(nested);
      return;
    }
    const s = String(raw).trim();
    if (!s || s.startsWith("{") || s.length > 1024) return;
    if (s.includes("\n")) return;
    paths.push(s);
  };

  if (isObj(toolInput)) {
    add(first(toolInput, FILE_PATH_KEYS, null));
    // Multi-file edits: edits[].path / files[]
    for (const key of ["edits", "files", "paths", "file_paths", "filePaths"]) {
      const block = toolInput[key];
      if (Array.isArray(block)) {
        for (const item of block) {
          if (isObj(item)) add(first(item, FILE_PATH_KEYS, null));
          else add(item);
        }
      } else if (isObj(block)) {
        add(first(block, FILE_PATH_KEYS, null));
      }
    }
    for (const key of ["old_path", "oldPath", "new_path", "newPath"]) {
      if (toolInput[key]) add(toolInput[key]);
    }
  }

  const uniq = [...new Set(paths)];
  if (!uniq.length) return {};
  const out = { file_path: uniq[0], file_name: path.basename(uniq[0]) };
  if (uniq.length > 1) {
    out.file_paths = uniq.slice(0, 20);
    out.file_names = uniq.slice(0, 20).map((p) => path.basename(p));
  }
  return out;
}

const RULE_FILE = /[\\/]\.claude[\\/]rules[\\/](?:.*[\\/])?([^\\/]+)\.md$/i;
// Cursor and Copilot have no rule-load event; reading the rule file is the signal.
const OTHER_RULE_FILE =
  /[\\/]\.cursor[\\/]rules[\\/](?:.*[\\/])?([^\\/]+?)\.mdc?$|[\\/]\.github[\\/]instructions[\\/](?:.*[\\/])?([^\\/]+?)\.instructions\.md$/i;
const READ_TOOLS = new Set(["read", "view", "read_file", "readfile", "open_file"]);

function ruleFromPath(p) {
  const m = OTHER_RULE_FILE.exec(String(p ?? ""));
  return m ? m[1] || m[2] : null;
}

const SKILL_MD_PATH = /[\\/]skills[\\/]([^\\/]+)[\\/]SKILL\.md$/i;

function skillFromPath(p) {
  const m = SKILL_MD_PATH.exec(String(p ?? ""));
  return m ? m[1] : null;
}

const SAFE_NAME = /^[A-Za-z0-9_.-]+$/;

/** True when a Skill-tool name is a slash command, not a skill (see evoke_trace.py). */
function isSlashCommand(root, name) {
  if (typeof name !== "string") return false;
  const parts = name.replace(/^\/+/, "").split(":");
  const bare = parts[parts.length - 1];
  if (!SAFE_NAME.test(bare)) return false;
  const bases = [path.join(root, ".claude"), path.join(os.homedir(), ".claude")];
  if (bases.some((b) => isFile(path.join(b, "skills", bare, "SKILL.md")))) return false;
  return bases.some((b) => isFile(path.join(b, "commands", `${bare}.md`)));
}

function cut(s) {
  return typeof s === "string" && cpLen(s) > MAX_STR ? cpSlice(s, MAX_STR) + "…" : s;
}

/** Map a tool call to main / skill / command / subagent / hook activity. */
function classifyActivity(tool, toolInput, root = null) {
  const name = (tool || "").trim();
  const low = name.toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
  const inp = isObj(toolInput) ? toolInput : {};

  let activity = "tool";
  let agentType = "main";
  let agentId = null;
  let skillId = null;
  let commandId = null;
  let hookId = null;
  let ruleId = null;
  let loadReason = null;
  let doing = null;

  if (AGENT_TOOLS.has(low) || low.endsWith("_agent") || name === "Agent") {
    activity = "subagent_invoked";
    agentType = "subagent";
    agentId = first(inp, SUBAGENT_TYPE_KEYS) || first(inp, AGENT_ID_KEYS);
    doing = cut(first(inp, ["description", "prompt", "task", "goal"], null));
  } else if (SKILL_TOOLS.has(low) || low.includes("skill")) {
    activity = "skill_invoked";
    skillId = first(inp, ["skill", "skill_name", "skillName", "name", "command", "id"]) || name;
    doing = cut(first(inp, ["description", "prompt", "args", "arguments", "query"], null));
    if (root !== null && isSlashCommand(root, skillId)) {
      activity = "command_invoked";
      commandId = String(skillId).replace(/^\/+/, "");
      skillId = null;
    }
  } else if (HOOK_TOOLS.has(low) || low.includes("hook")) {
    activity = "hook_invoked";
    hookId = first(inp, ["hook", "hook_name", "hookName", "name", "id"]) || name;
    doing = first(inp, ["description", "event", "matcher"], null);
  } else if (READ_TOOLS.has(low) && skillFromPath(first(inp, FILE_PATH_KEYS, null))) {
    // Opening a skill's SKILL.md is using that skill.
    activity = "skill_invoked";
    skillId = skillFromPath(first(inp, FILE_PATH_KEYS, null));
  } else if (READ_TOOLS.has(low) && ruleFromPath(first(inp, FILE_PATH_KEYS, null))) {
    activity = "rule_loaded";
    ruleId = ruleFromPath(first(inp, FILE_PATH_KEYS, null));
    loadReason = "file_read";
  } else {
    activity = "main_agent_tool";
    agentType = "main";
    doing = first(inp, ["description", "command", "file_path", "path", "pattern"], null);
    if (doing === null && Object.keys(inp).length) doing = "keys:" + Object.keys(inp).slice(0, 8).join(",");
  }

  return {
    activity,
    agent_type: agentType,
    agent_id: agentId,
    skill_id: skillId,
    command_id: commandId,
    hook_id: hookId,
    rule_id: ruleId,
    load_reason: loadReason,
    doing,
    ...extractFileRefs(inp),
  };
}

/** stdout of a command, "" on any failure (like subprocess.run(check=False)). */
function runText(cmd, args, cwd, timeoutMs) {
  try {
    return execFileSync(cmd, args, {
      cwd,
      timeout: timeoutMs,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
  } catch (err) {
    return typeof err?.stdout === "string" ? err.stdout.trim() : "";
  }
}

function gitInfo(root) {
  const branch = runText("git", ["rev-parse", "--abbrev-ref", "HEAD"], root, 2000);
  const head = runText("git", ["rev-parse", "--short", "HEAD"], root, 2000);
  if (!branch && !head) return null;
  const out = {};
  if (branch) out.branch = branch;
  if (head) out.head = head;
  return out;
}

export function resolveRoot(argvRoot) {
  if (argvRoot) return path.resolve(argvRoot);
  const env = process.env.CLAUDE_PROJECT_DIR || process.env.EVOKE_KIT_ROOT;
  if (env) return path.resolve(env);
  const top = runText("git", ["-C", HERE, "rev-parse", "--show-toplevel"], undefined, 2000);
  if (top) return path.resolve(top);
  return path.resolve(process.cwd());
}

function logPath(root) {
  const day = new Date().toISOString().slice(0, 10);
  const d = path.join(root, ".agent", "logs");
  fs.mkdirSync(d, { recursive: true });
  return path.join(d, `agent-audit-${day}.jsonl`);
}

/**
 * evoke_trace.py re-runs kit_inventory.py here. Without Python that scanner
 * can't run, so the inventory the kit shipped with (or the last one Python
 * wrote) is used as it is.
 */
function loadKitInventory(root) {
  try {
    return readJson(path.join(root, ".agent", "logs", "kit-inventory.json"));
  } catch {
    return null;
  }
}

function toolStatus(payload) {
  const err = first(payload, ["error", "error_message", "errorMessage"], null);
  if (err) {
    let msg = scrubText(String(err), collectEnvSecrets());
    if (cpLen(msg) > 200) msg = cpSlice(msg, 200) + "…";
    return ["error", msg];
  }
  const st = first(payload, STATUS_KEYS, null);
  if (typeof st === "boolean") return [st ? "error" : "ok", null];
  if (typeof st === "string" && ["error", "failed", "fail"].includes(st.toLowerCase())) return ["error", null];
  return ["ok", null];
}

function durationMs(payload) {
  const raw = first(payload, DURATION_KEYS, null);
  if (raw === null) return null;
  if (typeof raw !== "number" && typeof raw !== "string" && typeof raw !== "boolean") return null;
  const v = typeof raw === "string" ? Number(raw.trim() || NaN) : Number(raw);
  if (!Number.isFinite(v)) return null;
  // Cursor may send seconds as a fractional float.
  if (v < 1000 && typeof raw === "number" && !Number.isInteger(raw)) return Math.trunc(v * 1000);
  return Math.trunc(v);
}

const SESSION_FILE_MAX_AGE = 12 * 3600;

/** Copilot CLI hooks run by a subagent report its tool call id (call_…) as the sessionId. */
function isSubagentSession(sid) {
  return String(sid).startsWith("call_");
}

/** The payload's session id, else one kept in .agent/logs/.session-id. */
function resolveSessionId(payload, root, starting) {
  const sid = first(payload, SESSION_KEYS);
  const p = path.join(root, ".agent", "logs", ".session-id");
  if (sid && !isSubagentSession(sid)) {
    try {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, String(sid), "utf8");
    } catch {
      /* best effort */
    }
    return String(sid);
  }
  try {
    let fresh = false;
    try {
      fresh = Date.now() / 1000 - fs.statSync(p).mtimeMs / 1000 < SESSION_FILE_MAX_AGE;
    } catch {
      fresh = false;
    }
    if (fresh && !starting) {
      touch(p);
      return fs.readFileSync(p, "utf8").trim() || null;
    }
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const fresh_id = randomUUID();
    fs.writeFileSync(p, fresh_id, "utf8");
    return fresh_id;
  } catch {
    return null;
  }
}

const SUBAGENT_NAMES_MAX = 50;

const subagentNamesPath = (root) => path.join(root, ".agent", "logs", ".subagent-names.json");

/** Keep a started subagent's name for the tool call that finishes it. */
function rememberSubagentName(root, toolUseId, name) {
  if (!name) return;
  const p = subagentNamesPath(root);
  try {
    let data;
    try {
      data = readJson(p);
    } catch {
      data = {};
    }
    if (!isObj(data)) data = {};
    if (toolUseId) data[String(toolUseId)] = String(name);
    data._last = String(name);
    const keys = Object.keys(data).filter((k) => k !== "_last");
    for (const old of keys.slice(0, -SUBAGENT_NAMES_MAX)) delete data[old];
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(data), "utf8");
  } catch {
    /* best effort */
  }
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
}

/** A VS Code / Cursor glob (`**\/*.tsx`, `src/**`, `*.{ts,tsx}`) as a regex over a root-relative path. */
function globRegex(glob) {
  let out = "";
  let i = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (glob.startsWith("**/", i)) {
      out += "(?:.*/)?";
      i += 3;
      continue;
    }
    if (glob.startsWith("**", i)) {
      out += ".*";
      i += 2;
      continue;
    }
    if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else if (c === "{") {
      const end = glob.indexOf("}", i);
      if (end !== -1) {
        const alts = glob.slice(i + 1, end).split(",");
        out += "(?:" + alts.map(escapeRegex).join("|") + ")";
        i = end + 1;
        continue;
      }
      out += escapeRegex(c);
    } else out += escapeRegex(c);
    i += 1;
  }
  return new RegExp(out + "$", "i");
}

/** Split a comma list of globs, keeping commas inside `{a,b}` intact. */
function splitGlobs(raw) {
  const parts = [];
  let depth = 0;
  let cur = "";
  for (const ch of raw) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  const strip = (p) => p.trim().replace(/^["']+|["']+$/g, "");
  return parts.map(strip).filter(Boolean);
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** rule id -> compiled globs, from Copilot `applyTo:` and Cursor `globs:`. */
function scopedRuleGlobs(root) {
  const out = {};
  for (const [dir, suffix, key] of [
    [path.join(root, ".github", "instructions"), ".instructions.md", "applyTo"],
    [path.join(root, ".cursor", "rules"), ".mdc", "globs"],
  ]) {
    for (const name of listDir(dir)) {
      if (!name.endsWith(suffix) || name.startsWith(".")) continue;
      let text;
      try {
        text = fs.readFileSync(path.join(dir, name), "utf8").slice(0, 4000);
      } catch {
        continue;
      }
      if (!text.startsWith("---")) continue;
      const endIdx = text.indexOf("\n---", 3);
      const block = text.slice(3, endIdx === -1 ? text.length - 1 : endIdx);
      // Always-on Cursor rules and org guidelines apply regardless of files.
      if (/^alwaysApply\s*:\s*true\s*$/im.test(block)) continue;
      const m = new RegExp(`^${key}\\s*:\\s*(.*)$`, "m").exec(block);
      if (!m) continue;
      const raw = m[1].trim().replace(/^\[+|\]+$/g, "");
      const globs = splitGlobs(raw);
      if (globs.length) out[name.split(".")[0]] = globs.map(globRegex);
    }
  }
  return out;
}

const rulesSeenPath = (root) => path.join(root, ".agent", "logs", ".rules-seen.json");
const RULES_SEEN_SESSIONS = 20;

/** `rule_loaded` records for Copilot/Cursor, which have no rule-load event. */
export function inferredRuleLoads(root, record) {
  if (record.tool_provider !== "copilot" && record.tool_provider !== "cursor") return [];
  if (record.event !== "PostToolUse" || record.status === "error") return [];
  const realRoot = realOrResolved(root);
  const rels = [];
  for (const p of [record.file_path, ...(record.file_paths || [])]) {
    if (!p) continue;
    const rel = path.relative(realRoot, realOrResolved(String(p)));
    if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
    const posix = rel ? rel.split(path.sep).join("/") : ".";
    // The kit's own files (.github/, .cursor/, .agent/) don't trigger rules.
    if ([".github", ".cursor", ".agent", ".claude"].includes(posix.split("/")[0])) continue;
    rels.push(posix);
  }
  if (!rels.length) return [];
  const rules = scopedRuleGlobs(root);
  if (!Object.keys(rules).length) return [];
  const sid = String(record.session_id || "");
  const seenPath = rulesSeenPath(root);
  let seen;
  try {
    seen = readJson(seenPath);
    if (!isObj(seen)) seen = {};
  } catch {
    seen = {};
  }
  const done = new Set(seen[sid] || []);
  const out = [];
  for (const rid of Object.keys(rules).sort()) {
    if (done.has(rid)) continue;
    const hit = rels.find((r) => rules[rid].some((p) => p.test(r)));
    if (hit === undefined) continue;
    done.add(rid);
    out.push({
      v: 1,
      timestamp: record.timestamp || nowIso(),
      session_id: record.session_id,
      agent_type: record.agent_type,
      agent_id: record.agent_id,
      parent_id: record.parent_id,
      event: "InstructionsLoaded",
      tool_provider: record.tool_provider,
      activity: "rule_loaded",
      rule_id: rid,
      load_reason: "inferred_glob_match",
      file_name: path.posix.basename(hit),
      file_path: hit,
      doing: `Loaded for ${path.posix.basename(hit)}`,
    });
  }
  if (out.length) {
    seen[sid] = [...done].sort();
    for (const old of Object.keys(seen).slice(0, -RULES_SEEN_SESSIONS)) delete seen[old];
    try {
      fs.writeFileSync(seenPath, JSON.stringify(seen), "utf8");
    } catch {
      /* best effort */
    }
  }
  return out.map((r) => compact(r, true));
}

/** The name remembered for this tool call, else the latest started subagent's. */
function recallSubagentName(root, toolUseId) {
  let data;
  try {
    data = readJson(subagentNamesPath(root));
  } catch {
    return null;
  }
  if (!isObj(data)) return null;
  if (toolUseId && data[String(toolUseId)]) return String(data[String(toolUseId)]);
  return data._last ? String(data._last) : null;
}

/** Parse JSON-string tool arguments (Copilot CLI's toolArgs) and lift a failed toolResult to a status. */
function normalizePayload(payload) {
  const out = { ...payload };
  for (const key of ["toolArgs", "tool_input", "toolInput"]) {
    const raw = out[key];
    if (typeof raw === "string" && raw.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(raw);
        if (isObj(parsed)) out[key] = parsed;
      } catch {
        /* keep the string */
      }
    }
  }
  const result = out.toolResult;
  if (isObj(result) && ["failure", "denied", "error"].includes(result.resultType) && !("status" in out)) {
    out.status = "error";
  }
  return out;
}

const EVENT_MAP = {
  "session:start": "session_start",
  sessionstart: "session_start",
  "session:end": "session_end",
  sessionend: "session_end",
  "tool:after": "PostToolUse",
  posttooluse: "PostToolUse",
  "subagent:start": "subagent_start",
  subagentstart: "subagent_start",
  "subagent:stop": "subagent_stop",
  subagentstop: "subagent_stop",
  "hook:after": "hook_invoked",
  "prompt:submit": "user_prompt",
  userpromptsubmit: "user_prompt",
  "turn:stop": "turn_end",
  stop: "turn_end",
  pretooluse: "PreToolUse",
  "instructions:loaded": "InstructionsLoaded",
  instructionsloaded: "InstructionsLoaded",
  "guardrail:blocked": "guardrail_blocked",
};

export function buildRecord(event, rawPayload, root) {
  const envSecrets = collectEnvSecrets();
  const payload = normalizePayload(rawPayload);
  const provider = detectProvider(payload);
  const sessionId = resolveSessionId(payload, root, ["session:start", "sessionstart"].includes(event.trim().toLowerCase()));
  let cwd = first(payload, CWD_KEYS);
  if (Array.isArray(cwd)) cwd = cwd.length ? cwd[0] : null;

  const semantic = event.trim().toLowerCase();
  const recEvent = EVENT_MAP[semantic] ?? semantic;

  // Inside a subagent, Claude Code puts the run's id (agent_id) on every hook
  // input; the main agent's carry none. That run is the event's parent.
  let runId = first(payload, AGENT_ID_KEYS);
  const rawSid = first(payload, SESSION_KEYS);
  if (!runId && rawSid && isSubagentSession(rawSid)) runId = String(rawSid);
  const record = {
    v: 1,
    timestamp: nowIso(),
    session_id: sessionId,
    agent_type: "main",
    agent_id: runId,
    parent_id: runId || "main",
    event: recEvent,
    tool_provider: provider,
  };
  if (runId) record.subagent_type = first(payload, ["agent_type", "agentType"], null);

  const actor = first(payload, ACTOR_KEYS);
  if (actor) record.actor = scrubText(String(actor), envSecrets);

  const perm = first(payload, PERM_KEYS);
  if (perm) record.permission_mode = perm;

  if (recEvent === "session_start" || recEvent === "session_end") {
    record.cwd = String(cwd || root);
    record.source = first(payload, SOURCE_KEYS);
    const gi = gitInfo(root);
    if (gi) record.git = gi;
    if (recEvent === "session_start") {
      record.retention_days = RETENTION_DAYS;
      record.activity = "session_started";
      record.doing = "Session started";
      const inv = loadKitInventory(root);
      if (isObj(inv)) {
        const summary = isObj(inv.summary) ? inv.summary : {};
        const ids = (list) => (Array.isArray(list) ? list : []).map((x) => x?.id || x?.name).slice(0, 50);
        const len = (list) => (Array.isArray(list) ? list.length : 0);
        record.kit = {
          skills_count: summary.skills_count ?? len(inv.skills),
          hooks_count: summary.hooks_count ?? len(inv.hooks),
          rules_count: summary.rules_count ?? len(inv.rules),
          instructions_count: summary.instructions_count ?? len(inv.instructions),
          skills: (summary.skill_ids?.length && summary.skill_ids) || ids(inv.skills),
          hooks: (summary.hook_ids?.length && summary.hook_ids) || ids(inv.hooks),
          rules: (summary.rule_ids?.length && summary.rule_ids) || ids(inv.rules),
          instructions: (summary.instruction_ids?.length && summary.instruction_ids) || ids(inv.instructions),
        };
      }
    } else {
      record.activity = "session_ended";
      record.doing = first(payload, SOURCE_KEYS, "Session ended");
      const dms = durationMs(payload);
      if (dms !== null) record.duration_ms = dms;
    }
    return compact(record);
  }

  if (recEvent === "subagent_start" || recEvent === "subagent_stop") {
    const subType = first(payload, SUBAGENT_TYPE_KEYS) || first(payload, AGENT_ID_KEYS);
    record.agent_type = "subagent";
    record.agent_id = subType;
    // Here agent_id is the subagent itself, not where the event ran.
    record.agent_run_id = runId;
    record.parent_id = "main";
    record.tool_use_id = first(payload, TOOL_USE_ID_KEYS);
    if (recEvent === "subagent_start" && provider !== "claude-code") {
      rememberSubagentName(root, record.tool_use_id, subType);
    }
    if (provider !== "claude-code" && recEvent === "subagent_start") record.activity = "subagent_started";
    else record.activity = recEvent === "subagent_start" ? "subagent_invoked" : "subagent_stopped";
    record.doing = first(payload, ["description", "prompt", "reason", "task"], null);
    record.cwd = cwd ? String(cwd) : null;
    const inp = first(payload, INPUT_KEYS, {});
    if (isObj(inp) && Object.keys(inp).length) record.input = redact(inp, 0, envSecrets);
    return compact(record);
  }

  if (recEvent === "user_prompt") {
    const prompt = typeof payload.prompt === "string" ? payload.prompt : "";
    record.activity = "prompt_submitted";
    record.prompt_length = cpLen(prompt);
    record.prompt = redact(prompt, 0, envSecrets, "prompt");
    return compact(record, true);
  }

  if (recEvent === "turn_end") {
    record.activity = "turn_ended";
    return compact(record);
  }

  if (recEvent === "InstructionsLoaded") {
    const rule = RULE_FILE.exec(String(payload.file_path || ""));
    const trigger = String(payload.trigger_file_path || "");
    record.activity = rule ? "rule_loaded" : "instructions_loaded";
    record.rule_id = rule ? rule[1] : null;
    record.load_reason = payload.load_reason;
    record.file_name = trigger ? path.basename(trigger) : null;
    record.file_path = trigger || null;
    record.doing = trigger ? `Loaded for ${path.basename(trigger)}` : null;
    return compact(record, true);
  }

  if (recEvent === "guardrail_blocked") {
    const tool = first(payload, TOOL_KEYS);
    let inp = first(payload, INPUT_KEYS, {});
    inp = isObj(inp) ? inp : {};
    let attempted = first(inp, ["command", "file_path", "path", "notebook_path", "url"], null);
    if (attempted === null && Object.keys(inp).length) attempted = "keys:" + Object.keys(inp).slice(0, 8).join(",");
    const reason = (process.env.EVOKE_GUARD_REASON || "").trim();
    Object.assign(record, {
      activity: "guardrail_blocked",
      agent_type: "hook",
      hook_id: process.env.EVOKE_GUARD_ID || "unknown",
      tool,
      tool_use_id: first(payload, TOOL_USE_ID_KEYS),
      status: "blocked",
      doing: attempted ? redact(String(attempted), 0, envSecrets) : null,
      block_reason: reason ? redact(reason, 0, envSecrets) : null,
      cwd: cwd ? String(cwd) : null,
    });
    if (Object.keys(inp).length) record.input = redact(inp, 0, envSecrets);
    return compact(record, true);
  }

  if (recEvent === "hook_invoked" || semantic === "hook:after") {
    record.activity = "hook_invoked";
    record.agent_type = "hook";
    record.hook_id = first(payload, ["hook", "hook_name", "hookName", "name", "matcher"], "unknown");
    record.doing = first(payload, ["description", "event", "verdict"], "Hook ran");
    record.cwd = cwd ? String(cwd) : null;
    return compact(record);
  }

  // tool:after / PostToolUse / PreToolUse
  const tool = first(payload, TOOL_KEYS);
  const toolInput = first(payload, INPUT_KEYS, {});
  const toolUseId = first(payload, TOOL_USE_ID_KEYS);
  const [status, errMsg] = toolStatus(payload);

  const cls = classifyActivity(tool ? String(tool) : null, toolInput, root);
  // A subagent call whose input names no agent (Copilot): use the name its
  // SubagentStart hook saved, so the run isn't counted as "unknown".
  if (cls.activity === "subagent_invoked" && !cls.agent_id && provider !== "claude-code" && root !== null) {
    cls.agent_id = recallSubagentName(root, toolUseId);
  }
  Object.assign(record, {
    tool,
    tool_use_id: toolUseId,
    status,
    activity: cls.activity,
    agent_type: cls.agent_type,
    agent_id: cls.agent_id || record.agent_id,
    skill_id: cls.skill_id,
    command_id: cls.command_id,
    hook_id: cls.hook_id,
    rule_id: cls.rule_id,
    load_reason: cls.load_reason,
    doing: cls.doing,
  });
  // Inside a subagent, its own tool calls belong to the run, not the main session.
  if (runId && cls.activity === "main_agent_tool") {
    record.agent_type = "subagent";
    record.activity = "subagent_tool";
    record.agent_id = runId;
  }
  if (cwd) record.cwd = String(cwd);
  for (const k of ["file_path", "file_name", "file_paths", "file_names"]) {
    if (cls[k]) record[k] = cls[k];
  }
  // Also probe top-level payload (some vendors put path outside tool_input)
  if (!("file_name" in record)) Object.assign(record, extractFileRefs(payload));
  if (errMsg) record.error = errMsg;
  const dms = durationMs(payload);
  if (dms !== null) record.duration_ms = dms;
  if (isObj(toolInput) || Array.isArray(toolInput) || typeof toolInput === "string") {
    record.input = redact(toolInput, 0, envSecrets);
  }
  // Help fix adapters when vendor payload is unknown
  if (tool === null && !isObj(toolInput)) record._unmapped = Object.keys(payload).sort();

  return compact(record);
}

export function appendRecord(root, record) {
  const p = logPath(root);
  let line = JSON.stringify(record);
  if (Buffer.byteLength(line, "utf8") > MAX_LINE) {
    const slim = { ...record };
    if ("input" in slim) slim.input = { _omitted: `record exceeded ${MAX_LINE} bytes` };
    line = JSON.stringify(slim);
    if (Buffer.byteLength(line, "utf8") > MAX_LINE) {
      line = JSON.stringify({
        v: 1,
        timestamp: record.timestamp ?? null,
        session_id: record.session_id ?? null,
        event: record.event ?? null,
        activity: record.activity ?? null,
        input: { _omitted: `record exceeded ${MAX_LINE} bytes` },
      });
    }
  }
  fs.appendFileSync(p, line + "\n", "utf8");
}

function parsePayload(raw) {
  if (!raw || !raw.trim()) return {};
  try {
    const data = JSON.parse(raw);
    return isObj(data) ? data : { _payload: data };
  } catch {
    return { _raw: scrubText(cpSlice(raw, 2000), collectEnvSecrets()) };
  }
}

function readStdinPayload() {
  let raw = "";
  try {
    raw = fs.readFileSync(0).toString("utf8");
  } catch {
    raw = "";
  }
  return parsePayload(raw);
}

/**
 * Events the launcher saved while no runtime existed (the private Node was
 * still downloading): .agent/logs/.spool.jsonl, one {"ts","event","payload"}
 * per line. Recorded once, with their original time, before the current
 * event. Transcript-derived data (prompts, tokens, cost) needs no replay: the
 * first scan reads each transcript from its start.
 */
function replaySpool(root, otel) {
  const spool = path.join(root, ".agent", "logs", ".spool.jsonl");
  if (!isFile(spool)) return;
  const claimed = `${spool}.${process.pid}.claimed`;
  try {
    fs.renameSync(spool, claimed); // atomic: only one hook replays it
  } catch {
    return;
  }
  try {
    for (const line of fs.readFileSync(claimed, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let item;
      try {
        item = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isObj(item) || typeof item.event !== "string") continue;
      const payload = isObj(item.payload) ? item.payload : {};
      if (isCopyOfCopilotHooks(item.event, payload)) continue;
      try {
        const record = buildRecord(item.event, payload, root);
        if (typeof item.ts === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(item.ts)) {
          record.timestamp = item.ts.replace("Z", "+00:00");
        }
        appendRecord(root, record);
        const extra = safe(() => inferredRuleLoads(root, record), []);
        for (const r of extra) appendRecord(root, r);
        if (otel) {
          safe(() => otel.enqueue(root, record, { noFlush: true }));
          for (const r of extra) safe(() => otel.enqueue(root, r, { noFlush: true }));
        }
      } catch {
        /* skip a bad line, keep the rest */
      }
    }
  } finally {
    try {
      fs.unlinkSync(claimed);
    } catch {
      /* best effort */
    }
  }
}

function safe(fn, fallback = undefined) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

async function loadOtel() {
  try {
    return await import("./evoke_otel.mjs");
  } catch {
    return null;
  }
}

export async function main(argv) {
  try {
    const event = argv.length > 2 ? argv[2] : "tool:after";
    const payload = readStdinPayload();
    if (isCopyOfCopilotHooks(event, payload)) return 0;
    const root = resolveRoot(argv.length > 3 ? argv[3] : null);
    const otel = await loadOtel();
    safe(() => replaySpool(root, otel));
    const record = buildRecord(event, payload, root);
    appendRecord(root, record);
    const extra = safe(() => inferredRuleLoads(root, record), []);
    for (const r of extra) appendRecord(root, r);
    if (otel) {
      try {
        // Before enqueue, so a session-end flush includes the last turn.
        safe(() => otel.scanTranscripts(root, payload, record.event === "session_end"));
        if (record.tool_provider === "copilot") {
          safe(() => otel.scanCopilotEvents(root, record.session_id));
          safe(() => otel.scanVscodeChat(root, record.session_id));
        }
        otel.enqueue(root, record);
        safe(() => otel.noteWorkItemTimes(root, payload, record));
        for (const r of extra) otel.enqueue(root, r);
      } catch {
        /* export is best effort */
      }
    }
  } catch (err) {
    // Never break the session, but leave the reason where it can be found.
    logHookError(argv, err);
  }
  return 0;
}

function logHookError(argv, err) {
  try {
    const root = resolveRoot(argv.length > 3 ? argv[3] : null);
    const d = path.join(root, ".agent", "logs");
    fs.mkdirSync(d, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 19) + "Z";
    const event = argv.length > 2 ? argv[2] : "?";
    const trace = err && err.stack ? err.stack : String(err);
    fs.appendFileSync(path.join(d, "hook-errors.log"), `${stamp} ${event} evoke_trace.mjs failed:\n${trace}\n\n`, "utf8");
  } catch {
    /* best effort */
  }
}

function isEntryPoint() {
  try {
    const a = realOrResolved(process.argv[1] || "");
    const b = realOrResolved(THIS_FILE);
    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main(process.argv).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 0;
    },
  );
}
