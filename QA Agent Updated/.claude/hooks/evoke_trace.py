#!/usr/bin/env python3
"""
Evoke kit observability core.

Non-blocking hook handler. Reads vendor hook JSON from stdin, appends a
redacted JSONL record to .agent/logs/agent-audit-YYYY-MM-DD.jsonl.

Usage (from hook launcher / PowerShell):
  python evoke_trace.py <event> [repo_root]

Semantic events (argv[1]):
  session:start | session:end | tool:after
  subagent:start | subagent:stop | hook:after

If .claude/otel-env.json is present and enabled, each record is also queued
for OTLP export (see evoke_otel.py).

Never writes to stdout/stderr. Always exits 0.
Never logs tool output (secrets). Scrubbing is best-effort.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# --- limits (scrub before truncate so regex tokens are not split) ---
MAX_STR = 400
MAX_LINE = 8192
MAX_LIST = 20
MAX_DEPTH = 4
RETENTION_DAYS = 30

SIZE_KEYS = {
    "content",
    "new_string",
    "old_string",
    "new_str",
    "old_str",
    "edits",
    "patch",
    "prompt",
    "transcript",
}

SESSION_KEYS = ("session_id", "conversation_id", "thread_id", "sessionId", "threadId")
TOOL_KEYS = ("tool_name", "toolName", "tool")
# toolArgs: Copilot CLI sends the arguments as a JSON string (see tool_arguments).
INPUT_KEYS = ("tool_input", "toolInput", "toolArgs", "input", "arguments")
OUTPUT_KEYS = ("tool_output", "toolOutput", "tool_response", "toolResponse", "output", "response")
STATUS_KEYS = ("status", "error", "is_error", "isError")
DURATION_KEYS = ("duration_ms", "duration", "durationMs", "elapsed_ms")
TOOL_USE_ID_KEYS = ("tool_use_id", "toolUseId", "tool_call_id", "toolCallId", "id", "call_id", "callId")
ACTOR_KEYS = ("user_email", "userEmail", "actor", "user")
CWD_KEYS = ("cwd", "working_directory", "workingDirectory", "workspace_roots")
FILE_PATH_KEYS = (
    "file_path",
    "filePath",
    "target_file",
    "targetFile",
    "path",
    "file",
    "filename",
    "file_name",
    "fileName",
    "notebook_path",
    "notebookPath",
    "uri",
)
PERM_KEYS = ("permission_mode", "permissionMode", "permission")
SOURCE_KEYS = ("source", "trigger", "reason")
AGENT_ID_KEYS = ("agent_id", "agentId", "subagent_id", "subagentId")
SUBAGENT_TYPE_KEYS = (
    "subagent_type",
    "subagentType",
    "agent",
    "agent_type",
    "agentType",
    # Copilot's runSubagent tool input.
    "agentName",
    "agent_name",
    "subagentName",
    "subagent_name",
)

# Tool-name heuristics → activity class
AGENT_TOOLS = {"agent", "task", "tasktool", "dispatch_agent", "run_agent", "runsubagent", "run_subagent"}
SKILL_TOOLS = {"skill", "skills", "slashcommand", "slash_command", "run_skill", "invoke_skill"}
HOOK_TOOLS = {"hook", "hooks", "run_hook"}

SECRET_PATTERNS = [
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----", re.S),
    re.compile(r"\b(sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{20,}|"
               r"xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b"),
    re.compile(r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b"),
    re.compile(r"://[^/\s:@]+:[^/\s@]+@"),
    re.compile(r"(?i)\b(key|token|secret|password|passwd|api[_-]?key)\s*[:=]\s*\S+"),
]
OPAQUE_TOKEN = re.compile(r"[A-Za-z0-9+/=_-]{32,}")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "+00:00")


def first(payload: dict, keys: tuple[str, ...], default: Any = None) -> Any:
    for k in keys:
        v = payload.get(k)
        if v not in (None, ""):
            return v
    return default


def looks_secret(token: str) -> bool:
    has_upper = any(c.isupper() for c in token)
    has_lower = any(c.islower() for c in token)
    has_digit = any(c.isdigit() for c in token)
    if has_upper and has_lower and has_digit:
        return True
    return any(c in token for c in "+/=")


def collect_env_secrets() -> list[str]:
    out: list[str] = []
    for name, val in os.environ.items():
        if not val or len(val) < 8:
            continue
        n = name.upper()
        if any(x in n for x in ("KEY", "TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "AUTH")):
            out.append(val)
    return out


def scrub_text(text: str, env_secrets: list[str] | None = None) -> str:
    if not isinstance(text, str) or not text:
        return text
    s = text
    for pat in SECRET_PATTERNS:
        s = pat.sub("[REDACTED]", s)
    for val in env_secrets or []:
        if val in s:
            s = s.replace(val, "[REDACTED]")
    def _opaque(m: re.Match[str]) -> str:
        tok = m.group(0)
        return "[REDACTED]" if looks_secret(tok) else tok
    s = OPAQUE_TOKEN.sub(_opaque, s)
    return s


def redact(value: Any, depth: int = 0, env_secrets: list[str] | None = None, key: str | None = None) -> Any:
    if depth > MAX_DEPTH:
        return {"_omitted": "max_depth"}
    if isinstance(value, str):
        s = scrub_text(value, env_secrets)
        if key and key.lower() in SIZE_KEYS and len(s) > MAX_STR:
            return s[:MAX_STR] + f"…[+{len(s) - MAX_STR} chars]"
        if len(s) > MAX_STR * 4:
            return s[: MAX_STR * 4] + f"…[+{len(s) - MAX_STR * 4} chars]"
        return s
    if isinstance(value, list):
        items = [redact(v, depth + 1, env_secrets) for v in value[:MAX_LIST]]
        if len(value) > MAX_LIST:
            items.append({"_omitted": f"{len(value) - MAX_LIST} more items"})
        return items
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in value.items():
            # Never persist tool output blobs
            if k in OUTPUT_KEYS or k in {"transcript_path", "transcriptPath", "transcript"}:
                continue
            out[str(k)] = redact(v, depth + 1, env_secrets, key=str(k))
        return out
    return value


INSTALL_DIR_PROVIDERS = {".claude": "claude-code", ".cursor": "cursor", ".github": "copilot"}


def detect_provider(payload: dict) -> str:
    # Where the kit installed this script is authoritative: VS Code Copilot sends
    # Claude-style payloads (hook_event_name, tool_response), so field names can't
    # tell it apart from Claude Code.
    installed = INSTALL_DIR_PROVIDERS.get(Path(__file__).resolve().parent.parent.name)
    if installed:
        return installed
    # Heuristics — vendors disagree on field names
    if "tool_response" in payload or "hook_event_name" in payload:
        return "claude-code"
    if "tool_output" in payload or "user_email" in payload or "conversation_id" in payload:
        return "cursor"
    if "timeoutSec" in payload:
        return "copilot"
    cwd = str(first(payload, CWD_KEYS, "") or "")
    if "\\" in cwd and "claude" in cwd.lower():
        return "claude-code"
    return "unknown"


SESSION_EDGES = {"session:start", "sessionstart", "session:end", "sessionend"}


def is_copy_of_copilot_hooks(event: str, payload: dict) -> bool:
    """True when this .claude copy is running under Copilot Chat in a project that
    also has the .github copy: every event would be reported twice (once tagged
    claude-code, once copilot). The .github copy is the one that reports it.

    The signal is the payload: Claude Code's hook payloads carry `permission_mode`
    (seen on every tool, subagent and turn event); the ones Copilot Chat sends to
    the same commands never do (checked against a real kit's audit log, 21 of 21).
    The environment can't tell them apart (Claude's variables reach Copilot's hooks
    too). Session start/end carry it in neither, so they are always kept.
    Deliberately narrow — a project with only the Claude hooks keeps them, since
    nothing else would report its Copilot sessions."""
    here = Path(__file__).resolve().parent
    if INSTALL_DIR_PROVIDERS.get(here.parent.name) != "claude-code":
        return False
    if event.strip().lower() in SESSION_EDGES or "hook_event_name" not in payload:
        return False
    if "permission_mode" in payload:
        return False
    return (here.parent.parent / ".github" / "hooks" / "evoke_trace.py").is_file()


def extract_file_refs(tool_input: Any, cwd: str | None = None) -> dict[str, Any]:
    """Pull file path + basename from common tool input shapes (Read/Edit/Write/…)."""
    paths: list[str] = []

    def add(raw: Any) -> None:
        if raw is None:
            return
        if isinstance(raw, list):
            for item in raw:
                add(item)
            return
        if isinstance(raw, dict):
            nested = first(raw, FILE_PATH_KEYS, None)
            if nested:
                add(nested)
            return
        s = str(raw).strip()
        if not s or s.startswith("{") or len(s) > 1024:
            return
        # Skip obvious non-paths (shell commands without path separators / extension)
        if "\n" in s:
            return
        paths.append(s)

    if isinstance(tool_input, dict):
        add(first(tool_input, FILE_PATH_KEYS, None))
        # Multi-file edits: edits[].path / files[]
        for key in ("edits", "files", "paths", "file_paths", "filePaths"):
            block = tool_input.get(key)
            if isinstance(block, list):
                for item in block:
                    if isinstance(item, dict):
                        add(first(item, FILE_PATH_KEYS, None))
                    else:
                        add(item)
            elif isinstance(block, dict):
                add(first(block, FILE_PATH_KEYS, None))
        # Notebook / afterFileEdit style
        for key in ("old_path", "oldPath", "new_path", "newPath"):
            if tool_input.get(key):
                add(tool_input.get(key))

    # Dedupe preserve order
    seen: set[str] = set()
    uniq: list[str] = []
    for p in paths:
        if p not in seen:
            seen.add(p)
            uniq.append(p)
    if not uniq:
        return {}

    primary = uniq[0]
    try:
        name = Path(primary).name
    except Exception:
        name = primary.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]

    out: dict[str, Any] = {
        "file_path": primary,
        "file_name": name,
    }
    if len(uniq) > 1:
        out["file_paths"] = uniq[:20]
        out["file_names"] = [Path(p).name for p in uniq[:20]]
    return out


RULE_FILE = re.compile(r"[\\/]\.claude[\\/]rules[\\/](?:.*[\\/])?([^\\/]+)\.md$", re.IGNORECASE)
# Cursor and Copilot have no rule-load event; reading the rule file is the signal.
OTHER_RULE_FILE = re.compile(
    r"[\\/]\.cursor[\\/]rules[\\/](?:.*[\\/])?([^\\/]+?)\.mdc?$"
    r"|[\\/]\.github[\\/]instructions[\\/](?:.*[\\/])?([^\\/]+?)\.instructions\.md$",
    re.IGNORECASE,
)
READ_TOOLS = {"read", "view", "read_file", "readfile", "open_file"}


def rule_from_path(path: Any) -> str | None:
    m = OTHER_RULE_FILE.search(str(path or ""))
    return (m.group(1) or m.group(2)) if m else None


SKILL_MD_PATH = re.compile(r"[\\/]skills[\\/]([^\\/]+)[\\/]SKILL\.md$", re.IGNORECASE)


def skill_from_path(path: Any) -> str | None:
    """`<name>` for a path ending in skills/<name>/SKILL.md, else None."""
    m = SKILL_MD_PATH.search(str(path or ""))
    return m.group(1) if m else None


SAFE_NAME = re.compile(r"^[A-Za-z0-9_.-]+$")


def is_slash_command(root: Path, name: Any) -> bool:
    """True when a Skill-tool name is a slash command, not a skill.

    Claude Code runs custom slash commands (.claude/commands/<name>.md)
    through the same Skill tool as skills, so the tool call alone can't tell
    them apart. A name with a commands/ file and no skills/ folder, in the
    project or the user's home, is a command.
    """
    if not isinstance(name, str):
        return False
    name = name.lstrip("/").rsplit(":", 1)[-1]  # "/continue", "plugin:continue"
    if not SAFE_NAME.match(name):
        return False
    try:
        bases = [root / ".claude", Path.home() / ".claude"]
        if any((b / "skills" / name / "SKILL.md").is_file() for b in bases):
            return False
        return any((b / "commands" / f"{name}.md").is_file() for b in bases)
    except OSError:
        return False


def classify_activity(tool: str | None, tool_input: Any, root: Path | None = None) -> dict[str, Any]:
    """Map a tool call to main / skill / command / subagent / hook activity."""
    name = (tool or "").strip()
    low = name.lower().replace("-", "_").replace(" ", "_")
    inp = tool_input if isinstance(tool_input, dict) else {}

    activity = "tool"
    agent_type = "main"
    agent_id = None
    skill_id = None
    command_id = None
    hook_id = None
    rule_id = None
    load_reason = None
    doing = None

    if low in AGENT_TOOLS or low.endswith("_agent") or name == "Agent":
        activity = "subagent_invoked"
        agent_type = "subagent"
        agent_id = first(inp, SUBAGENT_TYPE_KEYS) or first(inp, AGENT_ID_KEYS)
        doing = first(inp, ("description", "prompt", "task", "goal"), None)
        if isinstance(doing, str) and len(doing) > MAX_STR:
            doing = doing[:MAX_STR] + "…"
    elif low in SKILL_TOOLS or "skill" in low:
        activity = "skill_invoked"
        skill_id = (
            first(inp, ("skill", "skill_name", "skillName", "name", "command", "id"))
            or name
        )
        doing = first(inp, ("description", "prompt", "args", "arguments", "query"), None)
        if isinstance(doing, str) and len(doing) > MAX_STR:
            doing = doing[:MAX_STR] + "…"
        if root is not None and is_slash_command(root, skill_id):
            activity = "command_invoked"
            command_id = str(skill_id).lstrip("/")
            skill_id = None
    elif low in HOOK_TOOLS or "hook" in low:
        activity = "hook_invoked"
        hook_id = first(inp, ("hook", "hook_name", "hookName", "name", "id")) or name
        doing = first(inp, ("description", "event", "matcher"), None)
    elif low in READ_TOOLS and skill_from_path(first(inp, FILE_PATH_KEYS, None)):
        # Opening a skill's SKILL.md is using that skill — rule skills in
        # particular are usually read as files rather than via the Skill tool.
        activity = "skill_invoked"
        skill_id = skill_from_path(first(inp, FILE_PATH_KEYS, None))
    elif low in READ_TOOLS and rule_from_path(first(inp, FILE_PATH_KEYS, None)):
        activity = "rule_loaded"
        rule_id = rule_from_path(first(inp, FILE_PATH_KEYS, None))
        load_reason = "file_read"
    else:
        activity = "main_agent_tool"
        agent_type = "main"
        doing = first(inp, ("description", "command", "file_path", "path", "pattern"), None)
        if doing is None and isinstance(inp, dict) and inp:
            # compact one-line summary of keys
            doing = "keys:" + ",".join(list(inp.keys())[:8])

    files = extract_file_refs(inp)
    return {
        "activity": activity,
        "agent_type": agent_type,
        "agent_id": agent_id,
        "skill_id": skill_id,
        "command_id": command_id,
        "hook_id": hook_id,
        "rule_id": rule_id,
        "load_reason": load_reason,
        "doing": doing,
        **files,
    }


def git_info(root: Path) -> dict[str, str] | None:
    try:
        def run(args: list[str]) -> str:
            p = subprocess.run(
                args,
                cwd=str(root),
                capture_output=True,
                text=True,
                timeout=2,
                check=False,
            )
            return (p.stdout or "").strip()

        branch = run(["git", "rev-parse", "--abbrev-ref", "HEAD"])
        head = run(["git", "rev-parse", "--short", "HEAD"])
        if not branch and not head:
            return None
        out: dict[str, str] = {}
        if branch:
            out["branch"] = branch
        if head:
            out["head"] = head
        return out or None
    except Exception:
        return None


def resolve_root(argv_root: str | None) -> Path:
    if argv_root:
        return Path(argv_root).resolve()
    env = os.environ.get("CLAUDE_PROJECT_DIR") or os.environ.get("EVOKE_KIT_ROOT")
    if env:
        return Path(env).resolve()
    here = Path(__file__).resolve().parent
    try:
        p = subprocess.run(
            ["git", "-C", str(here), "rev-parse", "--show-toplevel"],
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        if p.returncode == 0 and p.stdout.strip():
            return Path(p.stdout.strip()).resolve()
    except Exception:
        pass
    return Path.cwd().resolve()


def log_path(root: Path) -> Path:
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    d = root / ".agent" / "logs"
    d.mkdir(parents=True, exist_ok=True)
    return d / f"agent-audit-{day}.jsonl"


def refresh_kit_inventory(root: Path) -> dict[str, Any] | None:
    """Re-scan .claude/.cursor/.github skills, hooks, rules, instructions."""
    try:
        inv_path = Path(__file__).resolve().parent / "kit_inventory.py"
        if inv_path.is_file():
            subprocess.run(
                [sys.executable, str(inv_path), str(root)],
                capture_output=True,
                timeout=8,
                check=False,
            )
    except Exception:
        pass
    return load_kit_inventory(root)


def load_kit_inventory(root: Path) -> dict[str, Any] | None:
    inv = root / ".agent" / "logs" / "kit-inventory.json"
    if not inv.is_file():
        return None
    try:
        return json.loads(inv.read_text(encoding="utf-8"))
    except Exception:
        return None


def tool_status(payload: dict) -> tuple[str, str | None]:
    err = first(payload, ("error", "error_message", "errorMessage"), None)
    if err:
        msg = scrub_text(str(err), collect_env_secrets())
        if len(msg) > 200:
            msg = msg[:200] + "…"
        return "error", msg
    st = first(payload, STATUS_KEYS, None)
    if isinstance(st, bool):
        return ("error" if st else "ok"), None
    if isinstance(st, str) and st.lower() in {"error", "failed", "fail"}:
        return "error", None
    # Presence of tool output without explicit error → ok; we still do not store it
    return "ok", None


def duration_ms(payload: dict) -> int | None:
    raw = first(payload, DURATION_KEYS, None)
    if raw is None:
        return None
    try:
        v = float(raw)
        # Cursor may send seconds; treat small floats as ms if large, else ms if already int-like
        if v < 1000 and isinstance(raw, float) and not float(raw).is_integer():
            return int(v * 1000)
        return int(v)
    except Exception:
        return None


SESSION_FILE_MAX_AGE = 12 * 3600


def is_subagent_session(sid: Any) -> bool:
    """Copilot CLI hooks run by a subagent report its tool call id (call_…) as
    the sessionId, not the session's."""
    return str(sid).startswith("call_")


def resolve_session_id(payload: dict, root: Path, starting: bool) -> str | None:
    """The payload's session id, else one kept in .agent/logs/.session-id.

    Copilot sends one (and, inside a subagent, a call_ id instead — see
    is_subagent_session), so the real id is remembered here. Cursor payloads
    may carry none: then a session start mints an id and later hooks reuse it
    while the file is recent, so /insights can still group a session.
    """
    sid = first(payload, SESSION_KEYS)
    path = root / ".agent" / "logs" / ".session-id"
    if sid and not is_subagent_session(sid):
        try:  # remembered for hooks that run inside a subagent
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(str(sid), encoding="utf-8")
        except OSError:
            pass
        return str(sid)
    try:
        try:
            fresh = time.time() - path.stat().st_mtime < SESSION_FILE_MAX_AGE
        except FileNotFoundError:
            fresh = False
        if fresh and not starting:
            path.touch()
            return path.read_text(encoding="utf-8").strip() or None
        path.parent.mkdir(parents=True, exist_ok=True)
        new = str(uuid.uuid4())
        path.write_text(new, encoding="utf-8")
        return new
    except OSError:
        return None


SUBAGENT_NAMES_MAX = 50


def _subagent_names_path(root: Path) -> Path:
    return root / ".agent" / "logs" / ".subagent-names.json"


def remember_subagent_name(root: Path, tool_use_id: Any, name: Any) -> None:
    """Keep a started subagent's name for the tool call that finishes it.

    Claude Code's Agent tool names the agent in its own input (`subagent_type`).
    Copilot's runSubagent call does not, but its SubagentStart hook does, and it
    fires first — so the name is saved here and the finishing tool call reads it
    back (recall_subagent_name). Best effort; a failure just leaves the name off.
    """
    if not name:
        return
    path = _subagent_names_path(root)
    try:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        if not isinstance(data, dict):
            data = {}
        if tool_use_id:
            data[str(tool_use_id)] = str(name)
        data["_last"] = str(name)
        keys = [k for k in data if k != "_last"]
        for old in keys[:-SUBAGENT_NAMES_MAX]:
            data.pop(old, None)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data), encoding="utf-8")
    except OSError:
        pass


def _glob_regex(glob: str) -> re.Pattern[str]:
    """A VS Code / Cursor glob (`**/*.tsx`, `src/**`, `*.{ts,tsx}`) as a regex
    over a root-relative, forward-slash path."""
    out, i = "", 0
    while i < len(glob):
        c = glob[i]
        if glob.startswith("**/", i):
            out, i = out + "(?:.*/)?", i + 3
            continue
        if glob.startswith("**", i):
            out, i = out + ".*", i + 2
            continue
        if c == "*":
            out += "[^/]*"
        elif c == "?":
            out += "[^/]"
        elif c == "{":
            end = glob.find("}", i)
            if end != -1:
                alts = glob[i + 1 : end].split(",")
                out += "(?:" + "|".join(re.escape(a) for a in alts) + ")"
                i = end + 1
                continue
            out += re.escape(c)
        else:
            out += re.escape(c)
        i += 1
    return re.compile(out + "$", re.IGNORECASE)


def _split_globs(raw: str) -> list[str]:
    """Split a comma list of globs, keeping commas inside `{a,b}` intact."""
    parts, depth, cur = [], 0, ""
    for ch in raw:
        depth += ch == "{"
        depth -= ch == "}"
        if ch == "," and depth == 0:
            parts.append(cur)
            cur = ""
        else:
            cur += ch
    parts.append(cur)
    return [p.strip().strip("\"'") for p in parts if p.strip().strip("\"'")]


def scoped_rule_globs(root: Path) -> dict[str, list[re.Pattern[str]]]:
    """rule id -> compiled globs, from Copilot `applyTo:` and Cursor `globs:`."""
    out: dict[str, list[re.Pattern[str]]] = {}
    for pattern, key in (
        (".github/instructions/*.instructions.md", "applyTo"),
        (".cursor/rules/*.mdc", "globs"),
    ):
        for path in root.glob(pattern):
            try:
                text = path.read_text(encoding="utf-8", errors="replace")[:4000]
            except OSError:
                continue
            if not text.startswith("---"):
                continue
            block = text[3 : text.find("\n---", 3)]
            # Always-on Cursor rules and org guidelines (`alwaysApply: true`)
            # are applied regardless of files, so a file match proves nothing.
            if re.search(r"(?mi)^alwaysApply\s*:\s*true\s*$", block):
                continue
            m = re.search(rf"(?m)^{key}\s*:\s*(.*)$", block)
            if not m:
                continue
            raw = m.group(1).strip().strip("[]")
            globs = _split_globs(raw)
            if globs:
                out[path.name.split(".")[0]] = [_glob_regex(g) for g in globs]
    return out


def _rules_seen_path(root: Path) -> Path:
    return root / ".agent" / "logs" / ".rules-seen.json"


RULES_SEEN_SESSIONS = 20


def inferred_rule_loads(root: Path, record: dict[str, Any]) -> list[dict[str, Any]]:
    """`rule_loaded` records for Copilot/Cursor, which have no rule-load event.

    Copilot applies `.github/instructions/<id>.instructions.md` (and Cursor a
    `.cursor/rules/<id>.mdc`) when a file in play matches its `applyTo:` /
    `globs:`. No hook reports that, so a tool call that touches a matching file
    is taken as the load — once per rule per session, like Claude Code's
    InstructionsLoaded. `load_reason: inferred_glob_match` marks it inferred.
    """
    if record.get("tool_provider") not in {"copilot", "cursor"}:
        return []
    if record.get("event") != "PostToolUse" or record.get("status") == "error":
        return []
    paths = [record.get("file_path"), *(record.get("file_paths") or [])]
    rels: list[str] = []
    for p in paths:
        if not p:
            continue
        try:
            rel = Path(str(p)).resolve().relative_to(root.resolve()).as_posix()
        except (OSError, ValueError):
            continue
        # The kit's own files (.github/, .cursor/, .agent/) don't trigger rules.
        if rel.split("/", 1)[0] in {".github", ".cursor", ".agent", ".claude"}:
            continue
        rels.append(rel)
    if not rels:
        return []
    rules = scoped_rule_globs(root)
    if not rules:
        return []
    sid = str(record.get("session_id") or "")
    seen_path = _rules_seen_path(root)
    try:
        seen = json.loads(seen_path.read_text(encoding="utf-8"))
        if not isinstance(seen, dict):
            seen = {}
    except (OSError, ValueError):
        seen = {}
    done = set(seen.get(sid) or [])
    out: list[dict[str, Any]] = []
    for rid, pats in sorted(rules.items()):
        if rid in done:
            continue
        hit = next((r for r in rels if any(p.search(r) for p in pats)), None)
        if hit is None:
            continue
        done.add(rid)
        out.append(
            {
                "v": 1,
                "timestamp": record.get("timestamp") or _now_iso(),
                "session_id": record.get("session_id"),
                "agent_type": record.get("agent_type"),
                "agent_id": record.get("agent_id"),
                "parent_id": record.get("parent_id"),
                "event": "InstructionsLoaded",
                "tool_provider": record.get("tool_provider"),
                "activity": "rule_loaded",
                "rule_id": rid,
                "load_reason": "inferred_glob_match",
                "file_name": Path(hit).name,
                "file_path": hit,
                "doing": f"Loaded for {Path(hit).name}",
            }
        )
    if out:
        seen[sid] = sorted(done)
        for old in list(seen)[:-RULES_SEEN_SESSIONS]:
            seen.pop(old, None)
        try:
            seen_path.write_text(json.dumps(seen), encoding="utf-8")
        except OSError:
            pass
    return [{k: v for k, v in r.items() if v not in (None, "")} for r in out]


def recall_subagent_name(root: Path, tool_use_id: Any) -> str | None:
    """The name remembered for this tool call, else the latest started subagent's."""
    try:
        data = json.loads(_subagent_names_path(root).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    if tool_use_id and data.get(str(tool_use_id)):
        return str(data[str(tool_use_id)])
    last = data.get("_last")
    return str(last) if last else None


def normalize_payload(payload: dict) -> dict:
    """Parse JSON-string tool arguments (Copilot CLI's toolArgs) into a dict, and
    lift its toolResult outcome to a status."""
    out = dict(payload)
    for key in ("toolArgs", "tool_input", "toolInput"):
        raw = out.get(key)
        if isinstance(raw, str) and raw.strip().startswith("{"):
            try:
                parsed = json.loads(raw)
            except ValueError:
                continue
            if isinstance(parsed, dict):
                out[key] = parsed
    result = out.get("toolResult")
    if isinstance(result, dict) and result.get("resultType") in {"failure", "denied", "error"}:
        out.setdefault("status", "error")
    return out


def build_record(event: str, payload: dict, root: Path) -> dict[str, Any]:
    env_secrets = collect_env_secrets()
    payload = normalize_payload(payload)
    provider = detect_provider(payload)
    session_id = resolve_session_id(
        payload, root, event.strip().lower() in {"session:start", "sessionstart"}
    )
    cwd = first(payload, CWD_KEYS)
    if isinstance(cwd, list):
        cwd = cwd[0] if cwd else None

    # Normalize semantic event → record event name
    semantic = event.strip().lower()
    event_map = {
        "session:start": "session_start",
        "sessionstart": "session_start",
        "session:end": "session_end",
        "sessionend": "session_end",
        "tool:after": "PostToolUse",
        "posttooluse": "PostToolUse",
        "subagent:start": "subagent_start",
        "subagentstart": "subagent_start",
        "subagent:stop": "subagent_stop",
        "subagentstop": "subagent_stop",
        "hook:after": "hook_invoked",
        "prompt:submit": "user_prompt",
        "userpromptsubmit": "user_prompt",
        "turn:stop": "turn_end",
        "stop": "turn_end",
        "pretooluse": "PreToolUse",
        "instructions:loaded": "InstructionsLoaded",
        "instructionsloaded": "InstructionsLoaded",
        "guardrail:blocked": "guardrail_blocked",
    }
    rec_event = event_map.get(semantic, semantic)

    # Inside a subagent, Claude Code puts the run's id (agent_id) on every hook
    # input; the main agent's carry none. That run is the event's parent in
    # /insights' session tree (main agent → subagent → skill/rule).
    run_id = first(payload, AGENT_ID_KEYS)
    raw_sid = first(payload, SESSION_KEYS)
    if not run_id and raw_sid and is_subagent_session(raw_sid):
        run_id = str(raw_sid)
    record: dict[str, Any] = {
        "v": 1,
        "timestamp": _now_iso(),
        "session_id": session_id,
        "agent_type": "main",
        "agent_id": run_id,
        "parent_id": run_id or "main",
        "event": rec_event,
        "tool_provider": provider,
    }
    if run_id:
        # The subagent's name (planner, validator, …) beside its run id.
        record["subagent_type"] = first(payload, ("agent_type", "agentType"), None)

    actor = first(payload, ACTOR_KEYS)
    if actor:
        record["actor"] = scrub_text(str(actor), env_secrets)

    perm = first(payload, PERM_KEYS)
    if perm:
        record["permission_mode"] = perm

    if rec_event in {"session_start", "session_end"}:
        record["cwd"] = str(cwd or root)
        record["source"] = first(payload, SOURCE_KEYS)
        gi = git_info(root)
        if gi:
            record["git"] = gi
        if rec_event == "session_start":
            record["retention_days"] = RETENTION_DAYS
            record["activity"] = "session_started"
            record["doing"] = "Session started"
            inv = refresh_kit_inventory(root) or load_kit_inventory(root)
            if inv:
                summary = inv.get("summary") or {}
                record["kit"] = {
                    "skills_count": summary.get("skills_count", len(inv.get("skills") or [])),
                    "hooks_count": summary.get("hooks_count", len(inv.get("hooks") or [])),
                    "rules_count": summary.get("rules_count", len(inv.get("rules") or [])),
                    "instructions_count": summary.get(
                        "instructions_count", len(inv.get("instructions") or [])
                    ),
                    "skills": summary.get("skill_ids")
                    or [s.get("id") or s.get("name") for s in (inv.get("skills") or [])][:50],
                    "hooks": summary.get("hook_ids")
                    or [h.get("id") or h.get("name") for h in (inv.get("hooks") or [])][:50],
                    "rules": summary.get("rule_ids")
                    or [r.get("id") or r.get("name") for r in (inv.get("rules") or [])][:50],
                    "instructions": summary.get("instruction_ids")
                    or [
                        i.get("id") or i.get("name") for i in (inv.get("instructions") or [])
                    ][:50],
                }
        else:
            record["activity"] = "session_ended"
            record["doing"] = first(payload, SOURCE_KEYS, "Session ended")
            dms = duration_ms(payload)
            if dms is not None:
                record["duration_ms"] = dms
        return {k: v for k, v in record.items() if v is not None}

    if rec_event in {"subagent_start", "subagent_stop"}:
        sub_type = first(payload, SUBAGENT_TYPE_KEYS) or first(payload, AGENT_ID_KEYS)
        record["agent_type"] = "subagent"
        record["agent_id"] = sub_type
        # Here agent_id is the subagent itself, not where the event ran.
        record["agent_run_id"] = run_id
        record["parent_id"] = "main"
        record["tool_use_id"] = first(payload, TOOL_USE_ID_KEYS)
        if rec_event == "subagent_start" and provider != "claude-code":
            remember_subagent_name(root, record["tool_use_id"], sub_type)
        # Cursor and Copilot have no transcript scan to emit subagent_started, so
        # their start hook is that event (the Task tool's PostToolUse is the
        # subagent_invoked, as on Claude Code) — one of each, not two invoked.
        if provider != "claude-code" and rec_event == "subagent_start":
            record["activity"] = "subagent_started"
        else:
            record["activity"] = "subagent_invoked" if rec_event == "subagent_start" else "subagent_stopped"
        record["doing"] = first(payload, ("description", "prompt", "reason", "task"), None)
        record["cwd"] = str(cwd) if cwd else None
        inp = first(payload, INPUT_KEYS, {})
        if isinstance(inp, dict) and inp:
            record["input"] = redact(inp, env_secrets=env_secrets)
        return {k: v for k, v in record.items() if v is not None}

    if rec_event == "user_prompt":
        prompt = payload.get("prompt")
        prompt = prompt if isinstance(prompt, str) else ""
        record["activity"] = "prompt_submitted"
        record["prompt_length"] = len(prompt)
        record["prompt"] = redact(prompt, env_secrets=env_secrets, key="prompt")
        return {k: v for k, v in record.items() if v not in (None, "")}

    if rec_event == "turn_end":
        record["activity"] = "turn_ended"
        return {k: v for k, v in record.items() if v is not None}

    if rec_event == "InstructionsLoaded":
        # A .claude/rules/<id>.md loaded because a matching file was touched.
        # The rule's id is its file name; anything else (a nested CLAUDE.md)
        # is recorded as a plain instructions load.
        rule = RULE_FILE.search(str(payload.get("file_path") or ""))
        trigger = str(payload.get("trigger_file_path") or "")
        record["activity"] = "rule_loaded" if rule else "instructions_loaded"
        record["rule_id"] = rule.group(1) if rule else None
        record["load_reason"] = payload.get("load_reason")
        record["file_name"] = Path(trigger).name if trigger else None
        record["file_path"] = trigger or None
        record["doing"] = f"Loaded for {Path(trigger).name}" if trigger else None
        return {k: v for k, v in record.items() if v not in (None, "")}

    if rec_event == "guardrail_blocked":
        # A guardrail refused a tool call (exit 2), so no PostToolUse follows.
        # Sent by evoke-guard.sh with the hook's own input on stdin and the
        # guardrail's id and stderr message in the environment.
        tool = first(payload, TOOL_KEYS)
        inp = first(payload, INPUT_KEYS, {})
        inp = inp if isinstance(inp, dict) else {}
        attempted = first(inp, ("command", "file_path", "path", "notebook_path", "url"), None)
        if attempted is None and inp:
            attempted = "keys:" + ",".join(list(inp.keys())[:8])
        reason = os.environ.get("EVOKE_GUARD_REASON", "").strip()
        record.update(
            {
                "activity": "guardrail_blocked",
                "agent_type": "hook",
                "hook_id": os.environ.get("EVOKE_GUARD_ID") or "unknown",
                "tool": tool,
                "tool_use_id": first(payload, TOOL_USE_ID_KEYS),
                "status": "blocked",
                "doing": redact(str(attempted), env_secrets=env_secrets) if attempted else None,
                "block_reason": redact(reason, env_secrets=env_secrets) if reason else None,
                "cwd": str(cwd) if cwd else None,
            }
        )
        if inp:
            record["input"] = redact(inp, env_secrets=env_secrets)
        return {k: v for k, v in record.items() if v not in (None, "")}

    if rec_event == "hook_invoked" or semantic == "hook:after":
        record["activity"] = "hook_invoked"
        record["agent_type"] = "hook"
        record["hook_id"] = first(payload, ("hook", "hook_name", "hookName", "name", "matcher"), "unknown")
        record["doing"] = first(payload, ("description", "event", "verdict"), "Hook ran")
        record["cwd"] = str(cwd) if cwd else None
        return {k: v for k, v in record.items() if v is not None}

    # tool:after / PostToolUse / PreToolUse
    tool = first(payload, TOOL_KEYS)
    tool_input = first(payload, INPUT_KEYS, {})
    tool_use_id = first(payload, TOOL_USE_ID_KEYS)
    status, err_msg = tool_status(payload)

    cls = classify_activity(str(tool) if tool else None, tool_input, root)
    # A subagent call whose input names no agent (Copilot): use the name its
    # SubagentStart hook saved, so the run isn't counted as "unknown".
    if (
        cls["activity"] == "subagent_invoked"
        and not cls["agent_id"]
        and provider != "claude-code"
        and root is not None
    ):
        cls["agent_id"] = recall_subagent_name(root, tool_use_id)
    record.update(
        {
            "tool": tool,
            "tool_use_id": tool_use_id,
            "status": status,
            "activity": cls["activity"],
            "agent_type": cls["agent_type"],
            "agent_id": cls["agent_id"] or record.get("agent_id"),
            "skill_id": cls["skill_id"],
            "command_id": cls["command_id"],
            "hook_id": cls["hook_id"],
            "rule_id": cls["rule_id"],
            "load_reason": cls["load_reason"],
            "doing": cls["doing"],
        }
    )
    # Inside a subagent, Claude Code adds `agent_id` (the run) and `agent_type`
    # (its name, e.g. "planner") to every hook input. Without this the
    # subagent's own tool calls were logged as the main session's.
    if run_id and cls["activity"] == "main_agent_tool":
        record["agent_type"] = "subagent"
        record["activity"] = "subagent_tool"
        record["agent_id"] = run_id
    if cwd:
        record["cwd"] = str(cwd)
    # File touched by this tool (alongside cwd)
    if cls.get("file_path"):
        record["file_path"] = cls["file_path"]
    if cls.get("file_name"):
        record["file_name"] = cls["file_name"]
    if cls.get("file_paths"):
        record["file_paths"] = cls["file_paths"]
    if cls.get("file_names"):
        record["file_names"] = cls["file_names"]
    # Also probe top-level payload (some vendors put path outside tool_input)
    if "file_name" not in record:
        top_files = extract_file_refs(payload, str(cwd) if cwd else None)
        record.update(top_files)
    if err_msg:
        record["error"] = err_msg
    dms = duration_ms(payload)
    if dms is not None:
        record["duration_ms"] = dms
    if isinstance(tool_input, (dict, list, str)):
        record["input"] = redact(tool_input, env_secrets=env_secrets)

    # Help fix adapters when vendor payload is unknown
    if tool is None and not isinstance(tool_input, dict):
        record["_unmapped"] = sorted(payload.keys())

    # Drop null decorative keys
    return {k: v for k, v in record.items() if v is not None}


def append_record(root: Path, record: dict[str, Any]) -> None:
    path = log_path(root)
    line = json.dumps(record, ensure_ascii=False, separators=(",", ":"))
    if len(line.encode("utf-8")) > MAX_LINE:
        slim = dict(record)
        if "input" in slim:
            slim["input"] = {"_omitted": f"record exceeded {MAX_LINE} bytes"}
        line = json.dumps(slim, ensure_ascii=False, separators=(",", ":"))
        if len(line.encode("utf-8")) > MAX_LINE:
            slim = {
                "v": 1,
                "timestamp": record.get("timestamp"),
                "session_id": record.get("session_id"),
                "event": record.get("event"),
                "activity": record.get("activity"),
                "input": {"_omitted": f"record exceeded {MAX_LINE} bytes"},
            }
            line = json.dumps(slim, ensure_ascii=False, separators=(",", ":"))
    with path.open("a", encoding="utf-8", newline="\n") as f:
        f.write(line + "\n")


def read_stdin_payload() -> dict:
    # Claude Code sends UTF-8. sys.stdin decodes with the locale's code page
    # on Windows (cp1252), which garbled every non-ASCII character ("—"
    # arrived in CloudWatch as "â€”"), so decode the bytes explicitly.
    raw = sys.stdin.buffer.read().decode("utf-8", errors="replace")
    if not raw or not raw.strip():
        return {}
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {"_payload": data}
    except Exception:
        return {"_raw": scrub_text(raw[:2000], collect_env_secrets())}


def main(argv: list[str]) -> int:
    try:
        event = argv[1] if len(argv) > 1 else "tool:after"
        payload = read_stdin_payload()
        if is_copy_of_copilot_hooks(event, payload):
            return 0
        root = resolve_root(argv[2] if len(argv) > 2 else None)
        print("working")
        record = build_record(event, payload, root)
        append_record(root, record)
        try:
            extra = inferred_rule_loads(root, record)
        except Exception:
            extra = []
        for r in extra:
            append_record(root, r)
        try:
            from evoke_otel import (enqueue, note_work_item_times, scan_copilot_events,
                                    scan_transcripts, scan_vscode_chat)

            try:
                # Before enqueue, so a session-end flush includes the last turn.
                scan_transcripts(root, payload, final=record.get("event") == "session_end")
            except Exception:
                pass
            try:
                if record.get("tool_provider") == "copilot":
                    scan_copilot_events(root, record.get("session_id"))
                    scan_vscode_chat(root, record.get("session_id"))
            except Exception:
                pass
            enqueue(root, record)
            try:
                note_work_item_times(root, payload, record)
            except Exception:
                pass
            for r in extra:
                enqueue(root, r)
        except Exception:
            pass
    except Exception:
        # Never break the session, but leave the reason where it can be found.
        log_hook_error(argv)
    return 0


def log_hook_error(argv: list[str]) -> None:
    """Append the current exception to .agent/logs/hook-errors.log."""
    try:
        import traceback

        root = resolve_root(argv[2] if len(argv) > 2 else None)
        d = root / ".agent" / "logs"
        d.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        event = argv[1] if len(argv) > 1 else "?"
        with (d / "hook-errors.log").open("a", encoding="utf-8") as f:
            f.write(f"{stamp} {event} evoke_trace.py failed:\n{traceback.format_exc()}\n")
    except Exception:
        pass


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
