#!/usr/bin/env python3
"""
Evoke kit OTLP exporter.

Called in-process by evoke_trace.py after each audit record is written:
  enqueue(root, record) — write one OTLP-ready entry to its own file under
                          .agent/otel/ and, when due, spawn a detached flush.

Run as a script to flush (that is what the detached process does):
  python evoke_otel.py flush <repo_root>

Sends OTLP/HTTP JSON logs and delta-sum metrics to the endpoints in
.claude/otel-env.json. The hook path never touches the network, so it stays
well inside the 5-second hook timeout. Log delivery is at-least-once.

Endpoints must be https (http only for loopback) on an allowed host, see
allowed_hosts(). Opt out on a machine with TELEMETRY_EXPORT_DISABLED=1, or
"enabled": false in config.
"""

from __future__ import annotations

import json
import math
import os
import platform
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

# The kit's config dir differs per tool; the first one that has the file wins.
CONFIG_RELS = tuple(Path(d) / "otel-env.json" for d in (".claude", ".cursor", ".github"))
STATE_REL = Path(".agent") / "otel"
LOCK_NAME = "flush.lock"
STATUS_NAME = "status.json"
LAST_SPAWN_NAME = "last-spawn"
AGAIN_NAME = "flush.again"  # a flush that found the lock taken asks for one more pass
MAX_FLUSH_PASSES = 3
METRICS_BACKOFF_NAME = "metrics.backoff"  # mtime = last failed metrics post
METRICS_BACKOFF_SECONDS = 300
MAX_PENDING_METRICS = 50
WINDOW_NAME = "metrics-window"
DROPPED_NAME = "dropped.count"
CHUNK_RECORDS = 500
# Log backends such as CloudWatch reject a batch spanning more than 24 hours,
# which a resumed session's transcript backfill easily does.
CHUNK_SPAN_NS = 23 * 3600 * 10**9
MAX_VALUE = 200
# A guardrail's message is the "why" of a block; 200 chars cut it mid-sentence.
LONG_VALUE_KEYS = {"guardrail.reason": 600}
SCOPE = {"name": "evoke-trace-hook", "version": "1"}

# Endpoint hosts the exporter may send to. Kept in code, not in the config file,
# so editing otel-env.json alone cannot redirect data (and the API key) elsewhere.
# Override per machine with EVOKE_OTEL_ALLOWED_HOSTS=host1,host2.
DEFAULT_ALLOWED_HOSTS = (
    "nj8357mhp7.execute-api.us-east-1.amazonaws.com",  # dev: sdlc-playbook-otlp
    "z023r41ar0.execute-api.us-east-1.amazonaws.com",  # prod: sdlc-playbook-prod-otlp
)
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}

DEFAULTS: dict[str, Any] = {
    "enabled": True,
    "logs_endpoint": None,
    "metrics_endpoint": None,
    "headers": {},
    "resource_attributes": {"service.name": "evoke-kit"},
    "export_tool_events": False,
    "include_details": False,
    "include_prompts": False,
    "include_user_identity": False,
    "jira_tracking": False,
    "ado_tracking": False,
    "flush_interval_seconds": 5,
    "timeout_seconds": 10,
    "max_buffer_bytes": 5 * 1024 * 1024,
}
LIMITS = {
    "flush_interval_seconds": (1, 3600),
    "timeout_seconds": (1, 30),
    "max_buffer_bytes": (1024, 50 * 1024 * 1024),
}

ENV_REF = re.compile(r"\$\{([^}]*)\}")
ALLOWED_ENV = re.compile(r"^EVOKE_OTEL_[A-Z0-9_]+$")

# Audit-record fields exported by default: names, ids, status, basenames, durations.
BASE_FIELDS = {
    "event": "evoke.event",
    "activity": "evoke.activity",
    "session_id": "session.id",
    "tool_provider": "evoke.tool_provider",
    "agent_type": "agent.type",
    "agent_id": "agent.id",
    "agent_run_id": "agent.run_id",
    "parent_id": "parent.id",
    "subagent_type": "agent.name",
    "skill_id": "skill.id",
    "command_id": "command.id",
    "rule_id": "rule.id",
    "load_reason": "load_reason",
    "hook_id": "hook.id",
    "block_reason": "guardrail.reason",
    "tool": "tool.name",
    "tool_use_id": "tool.use_id",
    "status": "status",
    "duration_ms": "duration_ms",
    "file_name": "file.name",
    "permission_mode": "permission_mode",
    "source": "source",
}
# Only with "include_details": true — command text, prompts, paths, cwd.
DETAIL_FIELDS = {
    "doing": "evoke.doing",
    "file_path": "file.path",
    "cwd": "cwd",
    "error": "error.message",
}

# Estimated list price, USD per million tokens: (input, output, cache read).
# Cache writes: 5-minute 1.25x input, 1-hour 2x input. Fast mode: 2x.
# An estimate for dashboards, not the bill. Unknown models get no cost.
PRICES = {
    "claude-fable-5-1": (10.0, 50.0, 0.25),
    "claude-mythos-5-1": (10.0, 50.0, 0.25),
    "claude-fable-5": (10.0, 50.0, 1.0),
    "claude-opus-5-5": (4.0, 20.0, 0.20),
    "claude-opus-5": (5.0, 25.0, 0.50),
    "claude-opus-4-8": (5.0, 25.0, 0.50),
    "claude-opus-4-7": (5.0, 25.0, 0.50),
    "claude-opus-4-6": (5.0, 25.0, 0.50),
    "claude-sonnet-5-5": (2.0, 10.0, 0.20),
    "claude-sonnet-5": (2.0, 10.0, 0.20),
    "claude-sonnet-4-6": (3.0, 15.0, 0.30),
    "claude-haiku-5-5": (0.10, 0.50, 0.01),
    "claude-haiku-4-5": (1.0, 5.0, 0.10),
}
HAIKU_55_LONG = (0.50, 2.50, 0.05)  # prompts over 100K tokens
# Identity ("include_user_identity"): read from Claude Code's account file;
# an EVOKE_OTEL_* variable overrides each value. user.account_id is env-only.
# Sent as resource attributes (see resource()), on logs and metrics alike.
CLAUDE_ACCOUNT = {
    "user.id": ("userID",),
    "user.email": ("oauthAccount", "emailAddress"),
    "user.account_uuid": ("oauthAccount", "accountUuid"),
    "organization.id": ("oauthAccount", "organizationUuid"),
}
IDENTITY_ENV = {
    "user.id": "EVOKE_OTEL_USER_ID",
    "user.email": "EVOKE_OTEL_USER_EMAIL",
    "user.account_uuid": "EVOKE_OTEL_ACCOUNT_UUID",
    "user.account_id": "EVOKE_OTEL_ACCOUNT_ID",
    "organization.id": "EVOKE_OTEL_ORG_ID",
}
FINAL_AFTER_IDLE = 30  # seconds a subagent transcript must be idle to count as finished
MAX_PROMPT = 4000
MAX_EMITTED = 5000


# --- config ----------------------------------------------------------------

def load_config(root: Path) -> dict[str, Any] | None:
    if os.environ.get("TELEMETRY_EXPORT_DISABLED", "").strip().lower() in {"1", "true", "yes"}:
        return None
    path = next((root / rel for rel in CONFIG_RELS if (root / rel).is_file()), root / CONFIG_RELS[0])
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    cfg = {**DEFAULTS, **data}
    if not cfg.get("enabled"):
        return None
    for key, (lo, hi) in LIMITS.items():
        v = cfg[key]
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
            return None
        cfg[key] = min(max(v, lo), hi)
    headers = cfg.get("headers")
    attrs = cfg.get("resource_attributes")
    if not isinstance(headers, dict) or not all(isinstance(v, str) for v in headers.values()):
        return None
    if not isinstance(attrs, dict):
        return None
    for key in ("logs_endpoint", "metrics_endpoint"):
        if cfg.get(key) is not None and not endpoint_allowed(cfg[key]):
            return None
    if not (cfg.get("logs_endpoint") or cfg.get("metrics_endpoint")):
        return None
    return cfg


def allowed_hosts() -> set[str]:
    env = os.environ.get("EVOKE_OTEL_ALLOWED_HOSTS", "")
    hosts = {h.strip().lower() for h in env.split(",") if h.strip()} or set(DEFAULT_ALLOWED_HOSTS)
    return hosts | LOOPBACK_HOSTS


def endpoint_allowed(url: Any) -> bool:
    if not isinstance(url, str):
        return False
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    host = (parts.hostname or "").lower()
    if parts.username or parts.password or host not in allowed_hosts():
        return False
    return parts.scheme == "https" or (parts.scheme == "http" and host in LOOPBACK_HOSTS)


def resolve_headers(raw: dict[str, str]) -> tuple[dict[str, str], list[str]]:
    """Expand ${EVOKE_OTEL_*} from the environment.

    Returns (headers, missing). A header that references an unset, disallowed
    or unsafe variable is left out and its variable name is reported.
    """
    out: dict[str, str] = {}
    missing: list[str] = []
    for name, text in raw.items():
        refs = ENV_REF.findall(text)
        bad = [v for v in refs if not ALLOWED_ENV.match(v) or not os.environ.get(v)
               or any(c in os.environ[v] for c in "\r\n")]
        if bad:
            missing.extend(bad)
            continue
        out[str(name)] = ENV_REF.sub(lambda m: os.environ[m.group(1)], text)
    return out, missing


# --- hook side -------------------------------------------------------------

def state_dir(root: Path) -> Path:
    d = root / STATE_REL
    d.mkdir(parents=True, exist_ok=True)
    ignore = d / ".gitignore"
    if not ignore.exists():
        ignore.write_text("*\n", encoding="utf-8")
    return d


def pending_bytes(d: Path, include_metrics: bool = True) -> int:
    """Bytes waiting to be sent. The buffer cap counts records only: a metrics
    endpoint that keeps failing must not fill the cap and drop new records."""
    total = 0
    metrics = [*d.glob("metrics-*.pending")] if include_metrics else []
    for p in [*d.glob("buf-*.jsonl"), *d.glob("*.sending"), *metrics]:
        try:
            total += p.stat().st_size
        except OSError:
            pass
    return total


def clean(key: str, value: Any) -> Any:
    if not isinstance(value, str):
        return value
    from evoke_trace import collect_env_secrets, scrub_text

    if key == "file.name":
        if "://" in value:
            return None
        value = re.split(r"[?#]", value, 1)[0]
    value = scrub_text(value, collect_env_secrets())
    limit = LONG_VALUE_KEYS.get(key, MAX_VALUE)
    return value if len(value) <= limit else value[:limit] + "…"


def to_entry(record: dict[str, Any], include_details: bool) -> dict[str, Any]:
    fields = {**BASE_FIELDS, **(DETAIL_FIELDS if include_details else {})}
    attrs = {}
    for src, otel in fields.items():
        if record.get(src) in (None, ""):
            continue
        v = clean(otel, record[src])
        if v not in (None, ""):
            attrs[otel] = v
    return {"t": time.time_ns(), "a": attrs}


# --- Work item tagging: Jira stories and Azure DevOps work items ------------
# On in kits with the Jira MCP ("jira_tracking": true) and/or the Azure DevOps
# MCP ("ado_tracking": true). A prompt that names an item ties the session to
# it from that prompt on, so every later record carries jira.issue_key (the
# attribute /insights reads; Azure DevOps items are "AB#<id>", the form GitHub
# and Azure Boards use, with ticket.system "ado"). Each turn on an item
# (prompt -> Stop) is sent as a jira_phase record with its duration.
#   Jira:  "work on EVP-76", "EVP-76: ...", a /browse/ link. A bare key needs a
#          cue word or a link, so "UTF-8" or "ISO-9001" never match.
#   Azure: "AB#1234", "#1234" at the start, "work item 1234", "task #1234",
#          "work on #1234", "work on 1234" (ending the prompt or a clause), a
#          /_workitems/edit/ link. Plain numbers need a cue word and two
#          digits, so "fix 3 bugs" or "fix 10 tests" never matches.
_JIRA_KEY = r"(?<![A-Za-z0-9/-])([A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9})(?![0-9A-Za-z])"
_JIRA_CUE = r"(?i:\b(?:story|ticket|issue|jira|task|bug|work(?:ing)?\s+on|pick\s+up|fix|implement|resolve)\b)"
JIRA_PROMPT_KEYS = (
    re.compile(r"/browse/([A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9})(?![0-9])"),
    re.compile(r"^\s*" + _JIRA_KEY + r"\s*(?:$|[:\-\u2013]|" + _JIRA_CUE + r")"),
    re.compile(_JIRA_CUE + r"[^\n]{0,40}?" + _JIRA_KEY),
)
_ADO_ID = r"#?\s*([1-9][0-9]{1,8})(?![0-9])"
ADO_PROMPT_KEYS = (
    re.compile(r"/_workitems/edit/([1-9][0-9]{0,8})(?![0-9])"),
    re.compile(r"(?<![A-Za-z0-9])AB#([1-9][0-9]{0,8})(?![0-9])"),
    re.compile(r"^\s*#([1-9][0-9]{0,8})(?![0-9])"),
    re.compile(r"(?i:\b(?:work\s*item|wi|ado|azure\s*devops|pbi|user\s*story|story|task|bug|ticket|feature)\b)\s*" + _ADO_ID),
    re.compile(r"(?i:\b(?:work(?:ing)?\s+on|pick\s+up|fix|implement|resolve|close)\b)\s+#([1-9][0-9]{0,8})(?![0-9])"),
    # "work on 12583": a bare number counts only when it ends the prompt or a
    # clause, so "fix 10 tests" never matches.
    re.compile(r"(?i:\b(?:work(?:ing)?\s+on|pick\s+up|fix|implement|resolve|close)\b)\s+([1-9][0-9]{1,8})(?=\s*(?:$|[:.,;!?\-\u2013]))"),
)
# Context the IDE adds ahead of what the user typed (open file, selection,
# reminders). Dropped before matching, so "#1234 ..." still starts the prompt
# and a selected line of code never names an item.
_INJECTED_CONTEXT = re.compile(r"<(ide_[a-z_]+|system-reminder)>.*?</\1>", re.S)
JIRA_STATE = "jira-sessions.json"
# Running totals per work item, read by the workflow skills to log hours.
JIRA_TOTALS = "work-items.json"
JIRA_TOKEN_FIELDS = ("input_tokens", "output_tokens", "cache_read_tokens", "cache_creation_tokens")
JIRA_MAX_SESSIONS = 200


def _tracking(cfg: dict[str, Any]) -> tuple[str, ...]:
    """Which work item systems this kit tags: "jira", "ado", both or none."""
    return tuple(k for k, flag in (("jira", "jira_tracking"), ("ado", "ado_tracking")) if cfg.get(flag))


def jira_prompt_issue(text: Any, systems: tuple[str, ...] = ("jira",)) -> str | None:
    """The work item a prompt asks to work on ("EVP-76", or "AB#1234" for
    Azure DevOps), or None. Jira is tried first when a kit has both."""
    if not isinstance(text, str):
        return None
    text = _INJECTED_CONTEXT.sub("", text)
    if "jira" in systems:
        for rx in JIRA_PROMPT_KEYS:
            m = rx.search(text)
            if m:
                return m.group(1)
    if "ado" in systems:
        for rx in ADO_PROMPT_KEYS:
            m = rx.search(text)
            if m:
                return "AB#" + m.group(1)
    return None


def ticket_system(key: str) -> str:
    return "ado" if key.startswith("AB#") else "jira"


def _jira_load(d: Path) -> dict[str, Any]:
    try:
        data = json.loads((d / JIRA_STATE).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _jira_save(d: Path, state: dict[str, Any]) -> None:
    if len(state) > JIRA_MAX_SESSIONS:  # keep the most recently used sessions
        keep = sorted(state, key=lambda k: state[k].get("seen", 0))[-JIRA_MAX_SESSIONS:]
        state = {k: state[k] for k in keep}
    tmp = d / f"{JIRA_STATE}.{os.getpid()}.tmp"
    tmp.write_text(json.dumps(state), encoding="utf-8")
    tmp.replace(d / JIRA_STATE)


def note_jira_prompts(d: Path, cfg: dict[str, Any], session_id: Any,
                      prompts: list[tuple[int, str]]) -> None:
    """Record the story each prompt names (if any) and open a timed turn for
    the session's current story."""
    systems = _tracking(cfg)
    if not systems or not session_id or not prompts:
        return
    try:
        state = _jira_load(d)
        s = state.setdefault(str(session_id), {"keys": []})
        changed = False
        for t, text in sorted(prompts):
            issue = jira_prompt_issue(text, systems)
            current = s["keys"][-1][1] if s["keys"] else None
            if issue and issue != current:
                if s.get("turn_start") and current:
                    _jira_turn(d, current, s["turn_start"], t, session_id)
                s["keys"] = (s["keys"] + [[int(t), issue]])[-20:]
                changed = True
            if s["keys"]:
                s["turn_start"] = int(t)
                changed = True
        if changed:
            s["seen"] = time.time_ns()
            _jira_save(d, state)
    except Exception:
        pass


def end_jira_turn(d: Path, cfg: dict[str, Any], session_id: Any) -> None:
    """Close the open turn (Stop / session end) as a jira_phase record."""
    if not _tracking(cfg) or not session_id:
        return
    try:
        state = _jira_load(d)
        s = state.get(str(session_id))
        if not s or not s.get("turn_start") or not s.get("keys"):
            return
        _jira_turn(d, s["keys"][-1][1], s["turn_start"], time.time_ns(), session_id)
        s["turn_start"] = None
        s["seen"] = time.time_ns()
        _jira_save(d, state)
    except Exception:
        pass


def _jira_turn(d: Path, issue: str, start_ns: int, end_ns: int, session_id: Any) -> None:
    pending = d / "jira-pending.jsonl"
    ms = max(0, (int(end_ns) - int(start_ns)) // 1_000_000)
    a = {"evoke.event": "jira_phase", "evoke.activity": "jira_phase",
         "jira.issue_key": issue, "ticket.system": ticket_system(issue),
         "session.id": str(session_id), "duration_ms": ms}
    with pending.open("a", encoding="utf-8") as f:
        f.write(json.dumps({"t": int(end_ns), "a": a}) + "\n")
    _jira_add_totals(d, {issue: {"worked_ms": ms}})


def jira_time_spent(ms: int) -> str:
    """Jira work-log format, rounded up to the minute: "1h 25m", "3m"."""
    minutes = max(1, -(-int(ms) // 60_000))
    h, m = divmod(minutes, 60)
    return " ".join(p for p in (f"{h}h" if h else "", f"{m}m" if m else "") if p)


def _jira_add_totals(d: Path, add: dict[str, dict[str, float]]) -> None:
    """Add to each work item's running totals in work-items.json."""
    if not add:
        return
    path = d / JIRA_TOTALS
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            data = {}
    except (OSError, ValueError):
        data = {}
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    for issue, inc in add.items():
        row = data.setdefault(issue, {"worked_ms": 0, "calls": 0, "cost_usd": 0.0,
                                      **{f: 0 for f in JIRA_TOKEN_FIELDS}})
        for k, v in inc.items():
            row[k] = round(row.get(k, 0) + v, 7) if k == "cost_usd" else int(row.get(k, 0) + v)
        worked = row.get("worked_ms", 0)
        row["system"] = ticket_system(issue)
        row["time_spent"] = jira_time_spent(worked) if worked else None  # Jira work log
        row["hours"] = round(worked / 3_600_000, 2)  # Azure DevOps Completed Work
        row["updated_at"] = now
    tmp = path.with_name(f"{JIRA_TOTALS}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    tmp.replace(path)


def stamp_jira(d: Path, cfg: dict[str, Any], entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Tag each record of a story-linked session with the story active at its
    time, and add any closed jira_phase turns. Returns the entries to write."""
    if not _tracking(cfg):
        return entries
    try:
        pending = d / "jira-pending.jsonl"
        extra: list[dict[str, Any]] = []
        if pending.is_file():
            claimed = pending.with_name(f"jira-pending.{os.getpid()}.{time.time_ns()}.jsonl")
            pending.replace(claimed)
            for line in claimed.read_text(encoding="utf-8").splitlines():
                try:
                    extra.append(json.loads(line))
                except ValueError:
                    pass
            claimed.unlink()
        state = _jira_load(d)
        totals: dict[str, dict[str, float]] = {}
        if state:
            for e in entries:
                a = e.get("a") or {}
                s = state.get(str(a.get("session.id") or ""))
                if not s:
                    continue
                issue = None
                for t, key in s.get("keys", []):
                    if t <= int(e["t"]):
                        issue = key
                if issue:
                    a.setdefault("jira.issue_key", issue)
                    a.setdefault("ticket.system", ticket_system(issue))
                    if e.get("n") == "api_request":
                        inc = totals.setdefault(issue, {"calls": 0, "cost_usd": 0.0})
                        inc["calls"] += 1
                        inc["cost_usd"] += float(a.get("cost_usd") or 0)
                        for f in JIRA_TOKEN_FIELDS:
                            inc[f] = inc.get(f, 0) + int(a.get(f) or 0)
        _jira_add_totals(d, totals)
        return entries + extra
    except Exception:
        return entries


# Estimate / remaining / logged time, as Jira or Azure DevOps last reported it
# in a tool response the agent already received: jira_get_issue,
# jira_get_worklog, jira_add_worklog (Jira, seconds) and wit_work_item /
# wit_work_item_write (Azure DevOps, hours). Sent as a work_item_times record
# with every value known so far for the item, so /insights can take the latest.
ADO_TIME_FIELDS = {
    "estimate_ms": "Microsoft.VSTS.Scheduling.OriginalEstimate",
    "remaining_ms": "Microsoft.VSTS.Scheduling.RemainingWork",
    "logged_ms": "Microsoft.VSTS.Scheduling.CompletedWork",
}
JIRA_KEY_ONLY = re.compile(r"^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9}$")


def _json_dicts(value: Any, depth: int = 0):
    """Every dict in a tool response, parsing JSON text blocks on the way."""
    if depth > 8:
        return
    if isinstance(value, dict):
        yield value
        for v in value.values():
            yield from _json_dicts(v, depth + 1)
    elif isinstance(value, list):
        for v in value[:200]:
            yield from _json_dicts(v, depth + 1)
    elif isinstance(value, str) and value[:1] in "{[" and len(value) < 5_000_000:
        try:
            yield from _json_dicts(json.loads(value), depth + 1)
        except ValueError:
            pass


def _ms(value: Any, scale: float) -> int | None:
    try:
        return None if value is None or value == "" else int(round(float(value) * scale))
    except (TypeError, ValueError):
        return None


def work_item_times(tool: str, response: Any) -> dict[str, dict[str, int]]:
    """{item key: {estimate_ms, remaining_ms, logged_ms}} found in a response."""
    name = (tool or "").lower()
    out: dict[str, dict[str, int]] = {}
    if "jira_" in name:
        for d in _json_dicts(response):
            key = d.get("key")
            if not isinstance(key, str) or not JIRA_KEY_ONLY.match(key):
                continue
            vals: dict[str, int] = {}
            # Flat (the kit's Jira MCP simplifies issues) or nested under
            # "fields" (raw Jira REST, other Jira MCPs).
            raw = d.get("fields") if isinstance(d.get("fields"), dict) else {}
            tt = d.get("timetracking") or raw.get("timetracking")
            if isinstance(tt, dict):
                for field, src in (("estimate_ms", "originalEstimateSeconds"),
                                   ("remaining_ms", "remainingEstimateSeconds"),
                                   ("logged_ms", "timeSpentSeconds")):
                    v = _ms(tt.get(src), 1000)
                    if v is not None:
                        vals[field] = v
                vals.setdefault("logged_ms", 0)  # Jira omits timeSpentSeconds until work is logged
            for field, src in (("estimate_ms", "timeoriginalestimate"), ("remaining_ms", "timeestimate"),
                               ("logged_ms", "timespent")):
                v = _ms(d[src] if d.get(src) is not None else raw.get(src), 1000)
                if v is not None:
                    vals.setdefault(field, v)
            logs = d.get("worklogs")
            if isinstance(logs, list) and isinstance(d.get("total"), int) and d["total"] <= len(logs):
                vals["logged_ms"] = sum(_ms(w.get("timeSpentSeconds"), 1000) or 0
                                        for w in logs if isinstance(w, dict))
            if vals:
                out.setdefault(key, {}).update(vals)
    elif "wit_work_item" in name and "comment" not in name:
        for d in _json_dicts(response):
            fields, wid = d.get("fields"), d.get("id")
            if not isinstance(fields, dict) or not isinstance(wid, int):
                continue
            vals = {k: v for k, src in ADO_TIME_FIELDS.items()
                    if (v := _ms(fields.get(src), 3_600_000)) is not None}
            if vals:
                if "estimate_ms" in vals or "remaining_ms" in vals:
                    vals.setdefault("logged_ms", 0)
                out.setdefault(f"AB#{wid}", {}).update(vals)
    return out


def note_work_item_times(root: Path, payload: dict[str, Any], record: dict[str, Any]) -> None:
    """Called by evoke_trace.py on each tool call, with the response it never stores."""
    try:
        cfg = load_config(root)
        if cfg is None or not _tracking(cfg) or record.get("event") != "PostToolUse":
            return
        tool = str(record.get("tool") or payload.get("tool_name") or "")
        response = next((payload[k] for k in ("tool_response", "toolResponse", "tool_output", "toolOutput")
                         if k in payload), None)
        if response is None:
            return
        found = work_item_times(tool, response)
        if not found:
            return
        d = state_dir(root)
        path = d / JIRA_TOTALS
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                data = {}
        except (OSError, ValueError):
            data = {}
        entries = []
        now = time.time_ns()
        for key, vals in found.items():
            row = data.setdefault(key, {})
            known = dict(row.get("tracker") or {})
            known.update(vals)
            row["tracker"] = known  # what Jira / Azure DevOps last said
            a = {"evoke.event": "work_item_times", "evoke.activity": "work_item_times",
                 "jira.issue_key": key, "ticket.system": ticket_system(key),
                 "session.id": record.get("session_id"), **known}
            entries.append({"t": now, "a": {k: v for k, v in a.items() if v is not None}})
        tmp = path.with_name(f"{JIRA_TOTALS}.{os.getpid()}.tmp")
        tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
        tmp.replace(path)
        write_entries(d, cfg, entries)
    except Exception:
        pass


def write_entries(d: Path, cfg: dict[str, Any], entries: list[dict[str, Any]]) -> None:
    entries = stamp_jira(d, cfg, entries)  # may add closed jira_phase turns
    if not entries:
        return
    if pending_bytes(d, include_metrics=False) >= cfg["max_buffer_bytes"]:
        for _ in entries:
            bump_dropped(d)
        return
    text = "".join(json.dumps(e, ensure_ascii=False, separators=(",", ":")) + "\n" for e in entries)
    # One file per write: concurrent hooks never share a file handle.
    name = f"buf-{time.time_ns()}-{os.getpid()}"
    tmp = d / f"{name}.tmp"
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(d / f"{name}.jsonl")


PROMPTS_KEEP = 200


def prompts_path(d: Path, session_id: str) -> Path:
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", session_id)[:100]
    return d / "sessions" / f"{safe}.prompts.json"


def load_prompts(d: Path, session_id: str) -> list[list[Any]]:
    """[[time_ns, prompt_id], ...] of this session's prompts, oldest first."""
    try:
        data = json.loads(prompts_path(d, session_id).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [p for p in data if isinstance(p, list) and len(p) == 2] if isinstance(data, list) else []


def remember_prompt(d: Path, session_id: str, t_ns: int, prompt_id: str) -> None:
    """Copilot and Cursor mint a prompt.id at the prompt hook. Their model calls
    come from a log read later and carry none, so keep each prompt's id and time
    here for prompt_id_at() to stamp the calls with: it is what lets /insights
    time a prompt from the prompt to the last call it caused."""
    path = prompts_path(d, session_id)
    try:
        path.parent.mkdir(exist_ok=True)
        prompts = (load_prompts(d, session_id) + [[t_ns, prompt_id]])[-PROMPTS_KEEP:]
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(prompts), encoding="utf-8")
        tmp.replace(path)
    except OSError:
        pass


def prompt_id_at(prompts: list[list[Any]], t_ns: int) -> str | None:
    """The id of the latest prompt at or before t_ns, or None before the first."""
    found = None
    for at, pid in prompts:
        if isinstance(at, (int, float)) and at <= t_ns:
            found = pid
        else:
            break
    return found


def enqueue(root: Path, record: dict[str, Any]) -> None:
    cfg = load_config(root)
    if cfg is None:
        return
    d = state_dir(root)
    # Prompts are exported from the transcript (scan_transcripts), which has prompt.id.
    # Copilot's finish comes from its events file (scan_copilot_events) with a
    # call id; the hook's own copy has none and would count the run twice.
    from_events = (record.get("tool_provider") == "copilot"
                   and record.get("activity") == "subagent_invoked"
                   and record.get("event") == "PostToolUse"
                   and copilot_events_path(str(record.get("session_id") or "")) is not None)
    if cfg["export_tool_events"] and not from_events             and record.get("event") not in {"user_prompt", "turn_end"}:
        write_entries(d, cfg, [to_entry(record, bool(cfg["include_details"]))])
    # Copilot and Cursor have no transcript to scan, so their prompt hook is the
    # only source: counted as claude_code.user_prompt, like Claude Code's.
    if record.get("event") == "user_prompt" and record.get("tool_provider") != "claude-code":
        if isinstance(record.get("prompt"), str):
            note_jira_prompts(d, cfg, record.get("session_id"), [(time.time_ns(), record["prompt"])])
        # Same kit.* / team.id attributes Claude's transcript events carry.
        common = {k: v for k, v in cfg["resource_attributes"].items() if k != "service.name"}
        now_ns = time.time_ns()
        prompt_id = f"{record.get('session_id')}-{now_ns}"
        if record.get("session_id"):
            remember_prompt(d, str(record["session_id"]), now_ns, prompt_id)
        a = {**common, "session.id": record.get("session_id"),
             "event.name": "user_prompt", "event.timestamp": record.get("timestamp"),
             "prompt.id": prompt_id,
             "prompt_length": record.get("prompt_length"),
             "evoke.tool_provider": record.get("tool_provider")}
        write_entries(d, cfg, [{"t": time.time_ns(), "n": "user_prompt",
                                "a": {k: v for k, v in a.items() if v not in (None, "")}}])
    if record.get("event") in {"turn_end", "session_end"}:
        end_jira_turn(d, cfg, record.get("session_id"))
        write_entries(d, cfg, [])  # send the closed turn now
    urgent = record.get("event") in {"session_start", "session_end", "turn_end"}
    if urgent or flush_due(d, cfg["flush_interval_seconds"]):
        spawn_flush(root, d)


# --- transcript scan: claude_code.user_prompt / claude_code.api_request -----

def claude_account() -> dict[str, str]:
    base = os.environ.get("CLAUDE_CONFIG_DIR")
    path = Path(base) / ".claude.json" if base else Path.home() / ".claude.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    out = {}
    for attr, keys in CLAUDE_ACCOUNT.items():
        v: Any = data
        for k in keys:
            v = v.get(k) if isinstance(v, dict) else None
        if isinstance(v, str) and v:
            out[attr] = v
    return out


def git_email(root: Path | None) -> str | None:
    """The repo's git user.email, for tools with no Claude account file."""
    try:
        out = subprocess.run(["git", "config", "user.email"], cwd=str(root) if root else None,
                             capture_output=True, text=True, timeout=3).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None
    return out if "@" in out else None


def identity(root: Path | None = None) -> dict[str, str]:
    ids = claude_account()
    # Copilot and Cursor have no ~/.claude.json; /insights matches on user.email.
    if "user.email" not in ids and not os.environ.get(IDENTITY_ENV["user.email"]):
        email = git_email(root)
        if email:
            ids["user.email"] = email
    ids.update({attr: os.environ[env] for attr, env in IDENTITY_ENV.items() if os.environ.get(env)})
    return ids


def iso_to_ns(ts: Any) -> int:
    from datetime import datetime

    try:
        return int(datetime.fromisoformat(str(ts).replace("Z", "+00:00")).timestamp() * 1e9)
    except ValueError:
        return time.time_ns()


def estimate_cost(model: str, usage: dict[str, Any]) -> float | None:
    price = PRICES.get(model)
    if price is None:
        return None
    inp = int(usage.get("input_tokens") or 0)
    out = int(usage.get("output_tokens") or 0)
    read = int(usage.get("cache_read_input_tokens") or 0)
    created = usage.get("cache_creation") or {}
    w1h = int(created.get("ephemeral_1h_input_tokens") or 0)
    w5m = max(int(usage.get("cache_creation_input_tokens") or 0) - w1h, 0)
    if model == "claude-haiku-5-5" and inp + read + w5m + w1h > 100_000:
        price = HAIKU_55_LONG
    p_in, p_out, p_read = price
    cost = (inp * p_in + out * p_out + read * p_read + w5m * p_in * 1.25 + w1h * p_in * 2) / 1e6
    return cost * 2 if usage.get("speed") == "fast" else cost


def prompt_text(content: Any) -> str | None:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = [b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text"]
        return "\n".join(parts) if parts else None
    return None


def scan_file(path: Path, agent: str | None, st: dict[str, Any], ctx: dict[str, Any],
              done: bool) -> list[tuple[str, dict[str, Any], Any]]:
    """Read new complete lines of one transcript and pick out events.

    An assistant message is written several times while it streams; only the
    copy with a stop_reason (or the last copy once a later message follows,
    or the file is finished) has the final usage, and it is emitted once.
    """
    fs = st["files"].setdefault(str(path), {"offset": 0})
    offset = fs["offset"]
    with path.open("rb") as f:
        f.seek(offset)
        data = f.read()
    end = data.rfind(b"\n") + 1
    if end == 0:
        return []
    emitted = set(st["emitted"])
    out: list[tuple[str, dict[str, Any], Any]] = []
    msgs: dict[str, dict[str, Any]] = {}
    pos = 0
    for raw in data[:end].split(b"\n")[:-1]:
        line_start = offset + pos
        pos += len(raw) + 1
        try:
            r = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(r, dict):
            continue
        if r.get("version"):
            ctx["version"] = r["version"]
        if r.get("entrypoint"):
            ctx["entrypoint"] = r["entrypoint"]
        kind = r.get("type")
        if kind == "user" and agent is None and r.get("promptId"):
            st["prompt_id"] = r["promptId"]
            st["prompt_source"] = r.get("promptSource") or st.get("prompt_source")
            origin = (r.get("origin") or {}).get("kind")
            text = prompt_text((r.get("message") or {}).get("content"))
            key = f"p:{r['promptId']}"
            if origin == "human" and text is not None and key not in emitted:
                emitted.add(key)
                out.append(("prompt", r, text))
        elif kind == "assistant":
            m = r.get("message") or {}
            mid = m.get("id")
            if not mid or str(m.get("model", "")).startswith("<"):
                continue
            slot = msgs.setdefault(mid, {"start": line_start, "prompt_id": st.get("prompt_id")})
            slot["entry"] = r
    new_offset = offset + end
    last_mid = next(reversed(msgs), None)
    for mid, slot in msgs.items():
        m = slot["entry"]["message"]
        final = m.get("stop_reason") is not None or mid != last_mid or done
        if not final:
            # Re-read this message next time, with the prompt it belongs to.
            new_offset = min(new_offset, slot["start"])
            st["prompt_id"] = slot["prompt_id"]
            continue
        key = f"m:{mid}"
        if key not in emitted:
            emitted.add(key)
            out.append(("api", slot["entry"], slot["prompt_id"]))
    fs["offset"] = new_offset
    st["emitted"] = list(emitted)[-MAX_EMITTED:]
    return out


def subagent_meta(path: Path) -> dict[str, Any]:
    """Claude Code writes agent-<id>.meta.json beside a subagent's transcript:
    {"agentType": "validator", "toolUseId": "toolu_…", "description": …}."""
    try:
        meta = json.loads(path.with_name(f"{path.stem}.meta.json").read_text(encoding="utf-8"))
        return meta if isinstance(meta, dict) else {}
    except (OSError, ValueError):
        return {}


def subagent_started_entry(path: Path, meta: dict[str, Any], session_id: str,
                           include_details: bool) -> dict[str, Any]:
    """A subagent_started record — the first time a scan sees the run. Paired
    with the Agent tool's PostToolUse (subagent_invoked) by tool.use_id, so
    /insights can tell a running agent from a finished one. agent.run_id (the
    transcript's agent-<id>) is the id the run's own events carry as
    agent.id/parent.id — the link from a subagent to its skills and rules."""
    try:
        t = int(path.stat().st_ctime * 1e9)  # when the transcript appeared
    except OSError:
        t = time.time_ns()
    a = {"evoke.event": "SubagentStart", "evoke.activity": "subagent_started",
         "agent.type": "subagent", "agent.id": meta.get("agentType"),
         "agent.run_id": path.stem[len("agent-"):], "parent.id": "main",
         "tool.use_id": meta.get("toolUseId"), "session.id": session_id}
    if include_details:
        a["evoke.doing"] = meta.get("description")
    return {"t": t, "a": {k: v for k, v in a.items() if v not in (None, "")}}


def build_event(kind: str, r: dict[str, Any], extra: Any, agent: str | None,
                st: dict[str, Any], ctx: dict[str, Any], cfg: dict[str, Any],
                meta: dict[str, Any] | None = None) -> dict[str, Any]:
    """Shape one event like Claude Code's native OTel log records."""
    st["seq"] = st.get("seq", 0) + 1
    a: dict[str, Any] = {**ctx["common"], "session.id": ctx["session_id"]}
    if ctx.get("entrypoint"):
        a["terminal.type"] = ctx["entrypoint"]
    a.update({"event.name": "user_prompt" if kind == "prompt" else "api_request",
              "event.timestamp": r.get("timestamp"), "event.sequence": st["seq"]})
    if kind == "prompt":
        a["prompt.id"] = r["promptId"]
        a["prompt_length"] = len(extra)
        if cfg["include_prompts"]:
            from evoke_trace import collect_env_secrets, scrub_text

            text = scrub_text(extra, collect_env_secrets())
            a["prompt"] = text if len(text) <= MAX_PROMPT else text[:MAX_PROMPT] + "…"
        return {"t": iso_to_ns(r.get("timestamp")), "n": "user_prompt",
                "a": {k: v for k, v in a.items() if v is not None}}
    m = r["message"]
    usage = m.get("usage") or {}
    a.update({
        "prompt.id": extra,
        "model": m.get("model"),
        "input_tokens": int(usage.get("input_tokens") or 0),
        "output_tokens": int(usage.get("output_tokens") or 0),
        "cache_read_tokens": int(usage.get("cache_read_input_tokens") or 0),
        "cache_creation_tokens": int(usage.get("cache_creation_input_tokens") or 0),
    })
    cost = estimate_cost(str(m.get("model")), usage)
    if cost is not None:
        a["cost_usd"] = round(cost, 7)
        a["cost_usd_micros"] = int(round(cost * 1e6))
    a.update({
        "request_id": r.get("requestId"),
        "speed": "fast" if usage.get("speed") == "fast" else "normal",
        "query_source": "subagent" if agent else st.get("prompt_source"),
        "effort": r.get("effort"),
        "agent.id": agent,
        # The agent's name (validator, general-purpose, …), so /insights can
        # total tokens and cost per agent; agent.id is only the run's id.
        "agent.name": (meta or {}).get("agentType"),
    })
    return {"t": iso_to_ns(r.get("timestamp")), "n": "api_request",
            "a": {k: v for k, v in a.items() if v is not None}}


def take_lock(lock: Path, stale_after: float) -> bool:
    try:
        if time.time() - lock.stat().st_mtime > stale_after:
            claimed = lock.with_name(f"{lock.name}.stale-{os.getpid()}")
            lock.replace(claimed)
            claimed.unlink()
    except OSError:
        pass
    try:
        os.close(os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY))
        return True
    except OSError:
        return False


def scan_transcripts(root: Path, payload: dict[str, Any], final: bool) -> None:
    """Export new prompts and model calls from this session's transcripts."""
    cfg = load_config(root)
    if cfg is None:
        return
    tpath, sid = payload.get("transcript_path"), payload.get("session_id")
    if not isinstance(tpath, str) or not isinstance(sid, str):
        return
    main = Path(tpath)
    if not main.is_file():
        return
    d = state_dir(root)
    sdir = d / "sessions"
    sdir.mkdir(exist_ok=True)
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", sid)[:100]
    lock = sdir / f"{safe}.lock"
    if not take_lock(lock, stale_after=60):
        return  # another hook is scanning; the next one catches up
    try:
        state_path = sdir / f"{safe}.json"
        try:
            st = json.loads(state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            st = {}
        st.setdefault("files", {})
        st.setdefault("emitted", [])
        common = {k: v for k, v in cfg["resource_attributes"].items() if k != "service.name"}
        # User identity is not copied here; resource() carries it.
        ctx: dict[str, Any] = {"session_id": sid, "common": common}
        sub_dir = main.with_suffix("") / "subagents"
        files = [(main, None)] + [(p, p.stem[len("agent-"):]) for p in sorted(sub_dir.glob("agent-*.jsonl"))]
        entries = []
        started = st.setdefault("started", [])
        for path, agent in files:
            meta = subagent_meta(path) if agent else {}
            if agent and meta and agent not in started and cfg["export_tool_events"]:
                started.append(agent)
                entries.append(subagent_started_entry(path, meta, sid, bool(cfg["include_details"])))
            try:
                idle = time.time() - path.stat().st_mtime > FINAL_AFTER_IDLE
                found = scan_file(path, agent, st, ctx, final or idle)
            except OSError:
                continue
            if agent is None:
                note_jira_prompts(d, cfg, sid, [(iso_to_ns(r.get("timestamp")), extra)
                                                for kind, r, extra in found if kind == "prompt"])
            entries.extend(build_event(kind, r, extra, agent, st, ctx, cfg, meta) for kind, r, extra in found)
        st["started"] = started[-MAX_EMITTED:]
        write_entries(d, cfg, entries)
        if ctx.get("version"):
            (d / "service-version").write_text(str(ctx["version"]), encoding="utf-8")
        tmp = state_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(st), encoding="utf-8")
        tmp.replace(state_path)
    finally:
        try:
            lock.unlink()
        except OSError:
            pass


COPILOT_STATE = Path.home() / ".copilot" / "session-state"


def copilot_events_path(session_id: str) -> Path | None:
    """Copilot's own log of a session, with a usage record per model request."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,100}", session_id or ""):
        return None
    p = COPILOT_STATE / session_id / "events.jsonl"
    return p if p.is_file() else None


def copilot_event(r: dict[str, Any], ctx: dict[str, Any], st: dict[str, Any]) -> dict[str, Any] | None:
    """One events.jsonl line as an exporter entry, or None to skip it."""
    kind, data = r.get("type"), r.get("data") or {}
    t = iso_to_ns(r.get("timestamp"))
    if kind == "subagent.started":
        # toolCallId is the sessionId the subagent's own hooks report.
        a = {"evoke.event": "SubagentStart", "evoke.activity": "subagent_started",
             "agent.type": "subagent", "agent.id": data.get("agentName"),
             "agent.run_id": data.get("toolCallId"), "parent.id": "main",
             "tool.use_id": data.get("toolCallId"), "session.id": ctx["session_id"],
             "evoke.tool_provider": "copilot"}
        # agentName is the agent's type ("explore" for an ad-hoc run); the name the
        # model gave it and its description live in agentDisplayName/agentDescription.
        display = data.get("agentDisplayName")
        if display and display != data.get("agentName"):
            a["agent.display_name"] = str(display)[:80]
        if data.get("agentDescription"):
            a["evoke.doing"] = str(data["agentDescription"])[:160]
        return {"t": t, "a": {k: v for k, v in a.items() if v not in (None, "")}}
    if kind in {"subagent.completed", "subagent.failed"}:
        # The finish, paired with subagent_started by tool.use_id. The Task
        # tool's own PostToolUse can't do it: Copilot sends it no call id.
        failed = kind == "subagent.failed"
        a = {"evoke.event": "PostToolUse", "evoke.activity": "subagent_invoked",
             "agent.type": "subagent", "agent.id": data.get("agentName"),
             "parent.id": "main", "tool.use_id": data.get("toolCallId"),
             "tool.name": "task", "status": "error" if failed else "ok",
             "duration_ms": data.get("durationMs"), "session.id": ctx["session_id"],
             "evoke.tool_provider": "copilot"}
        return {"t": t, "a": {k: v for k, v in a.items() if v not in (None, "")}}
    if kind != "session.usage_record":
        return None
    u = data.get("usage") or {}
    model = str(u.get("model") or "unknown")
    if model.lower().startswith("claude-"):
        model = model.lower().replace(".", "-")  # Copilot: claude-sonnet-5.5; Claude: -5-5
    read = int(u.get("cacheReadTokens") or 0)
    write = int(u.get("cacheWriteTokens") or 0)
    # Copilot's inputTokens includes cached tokens; Claude's input_tokens doesn't.
    fresh = max(int(u.get("inputTokens") or 0) - read - write, 0)
    out = int(u.get("outputTokens") or 0)
    st["seq"] = st.get("seq", 0) + 1
    a = {**ctx["common"], "session.id": ctx["session_id"], "event.name": "api_request",
         "event.timestamp": r.get("timestamp"), "event.sequence": st["seq"],
         "model": model, "input_tokens": fresh, "output_tokens": out,
         "cache_read_tokens": read, "cache_creation_tokens": write,
         "request_id": u.get("apiCallId"), "evoke.tool_provider": "copilot",
         "query_source": u.get("initiator"),
         "prompt.id": prompt_id_at(ctx.get("prompts") or [], t)}
    # "cost" in the record is premium-request units, not dollars: price the tokens.
    cost = estimate_cost(model,
                         {"input_tokens": fresh, "output_tokens": out,
                          "cache_read_input_tokens": read, "cache_creation_input_tokens": write})
    if cost is not None:
        a["cost_usd"] = round(cost, 7)
        a["cost_usd_micros"] = int(round(cost * 1e6))
    return {"t": t, "n": "api_request", "a": {k: v for k, v in a.items() if v not in (None, "")}}


def scan_copilot_events(root: Path, session_id: str | None) -> None:
    """Export Copilot's per-request token usage as claude_code.api_request."""
    cfg = load_config(root)
    path = copilot_events_path(session_id or "")
    if cfg is None or path is None:
        return
    d = state_dir(root)
    sdir = d / "sessions"
    sdir.mkdir(exist_ok=True)
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", session_id)[:100]
    lock = sdir / f"{safe}.copilot.lock"
    if not take_lock(lock, stale_after=60):
        return
    try:
        state_path = sdir / f"{safe}.copilot.json"
        try:
            st = json.loads(state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            st = {}
        offset = int(st.get("offset", 0))
        with path.open("rb") as f:
            f.seek(offset)
            data = f.read()
        end = data.rfind(b"\n") + 1
        if end == 0:
            return
        common = {k: v for k, v in cfg["resource_attributes"].items() if k != "service.name"}
        ctx = {"session_id": session_id, "common": common, "prompts": load_prompts(d, session_id)}
        entries = []
        for raw in data[:end].split(b"\n")[:-1]:
            try:
                r = json.loads(raw)
            except ValueError:
                continue
            e = copilot_event(r, ctx, st) if isinstance(r, dict) else None
            if e and (e.get("n") or cfg["export_tool_events"]):
                entries.append(e)
        write_entries(d, cfg, entries)
        st["offset"] = offset + end
        tmp = state_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(st), encoding="utf-8")
        tmp.replace(state_path)
    finally:
        try:
            lock.unlink()
        except OSError:
            pass


def vscode_user_dirs() -> list[Path]:
    """VS Code's per-user data dirs (stable and Insiders) for this OS."""
    names = ("Code", "Code - Insiders")
    if sys.platform == "win32":
        base = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return [base / n / "User" for n in names]


def vscode_chat_path(session_id: str) -> Path | None:
    """The VS Code Copilot Chat panel's log of a session. Undocumented VS Code
    storage: workspaceStorage/<hash>/chatSessions/<session>.jsonl."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,100}", session_id or ""):
        return None
    for user in vscode_user_dirs():
        for p in (user / "workspaceStorage").glob(f"*/chatSessions/{session_id}.jsonl"):
            return p
    return None


def chat_results(node: Any, out: list[dict[str, Any]]) -> None:
    """Collect every result `metadata` object that carries token counts."""
    if isinstance(node, dict):
        if "promptTokens" in node and "outputTokens" in node and node.get("responseId"):
            out.append(node)
        for v in node.values():
            chat_results(v, out)
    elif isinstance(node, list):
        for v in node:
            chat_results(v, out)


def vscode_chat_event(md: dict[str, Any], ctx: dict[str, Any], st: dict[str, Any]) -> dict[str, Any]:
    """One chat request as an api_request. The panel reports prompt and output
    tokens only (no cache split), so cost is priced as plain input and output."""
    model = str(md.get("resolvedModel") or "unknown")
    if model.lower().startswith("claude-"):
        model = model.lower().replace(".", "-")
    inp, out = int(md.get("promptTokens") or 0), int(md.get("outputTokens") or 0)
    st["seq"] = st.get("seq", 0) + 1
    now = time.time_ns()
    a = {**ctx["common"], "session.id": ctx["session_id"], "event.name": "api_request",
         "event.timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now / 1e9)),
         "event.sequence": st["seq"], "model": model, "input_tokens": inp,
         "output_tokens": out, "cache_read_tokens": 0, "cache_creation_tokens": 0,
         "request_id": md.get("responseId"), "evoke.tool_provider": "copilot",
         "prompt.id": prompt_id_at(ctx.get("prompts") or [], now)}
    cost = estimate_cost(model, {"input_tokens": inp, "output_tokens": out})
    if cost is not None:
        a["cost_usd"] = round(cost, 7)
        a["cost_usd_micros"] = int(round(cost * 1e6))
    return {"t": now, "n": "api_request", "a": {k: v for k, v in a.items() if v not in (None, "")}}


def scan_vscode_chat(root: Path, session_id: str | None) -> None:
    """Export the VS Code chat panel's per-request tokens as api_request."""
    cfg = load_config(root)
    path = vscode_chat_path(session_id or "")
    if cfg is None or path is None:
        return
    d = state_dir(root)
    sdir = d / "sessions"
    sdir.mkdir(exist_ok=True)
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", session_id)[:100]
    lock = sdir / f"{safe}.vscode.lock"
    if not take_lock(lock, stale_after=60):
        return
    try:
        state_path = sdir / f"{safe}.vscode.json"
        try:
            st = json.loads(state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            st = {}
        # A result line is patched in place while a response streams, so it is
        # re-read each time and a request is exported once, by responseId.
        emitted = set(st.get("emitted", []))
        common = {k: v for k, v in cfg["resource_attributes"].items() if k != "service.name"}
        ctx = {"session_id": session_id, "common": common, "prompts": load_prompts(d, session_id)}
        entries = []
        with path.open("r", encoding="utf-8", errors="replace") as f:
            for line in f:
                if not line.endswith("\n"):
                    break  # still being written
                try:
                    found: list[dict[str, Any]] = []
                    chat_results(json.loads(line), found)
                except ValueError:
                    continue
                for md in found:
                    if md["responseId"] not in emitted:
                        emitted.add(md["responseId"])
                        entries.append(vscode_chat_event(md, ctx, st))
        write_entries(d, cfg, entries)
        st["emitted"] = list(emitted)[-MAX_EMITTED:]
        tmp = state_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(st), encoding="utf-8")
        tmp.replace(state_path)
    finally:
        try:
            lock.unlink()
        except OSError:
            pass


def bump_dropped(d: Path) -> None:
    """Approximate count of records dropped at the buffer cap (racy, unlocked)."""
    path = d / DROPPED_NAME
    try:
        n = int(path.read_text(encoding="utf-8").strip() or 0)
    except (OSError, ValueError):
        n = 0
    path.write_text(str(n + 1), encoding="utf-8")


def flush_due(d: Path, interval: float) -> bool:
    try:
        return time.time() - (d / LAST_SPAWN_NAME).stat().st_mtime >= interval
    except OSError:
        return True


def spawn_flush(root: Path, d: Path) -> None:
    (d / LAST_SPAWN_NAME).write_text(str(time.time()), encoding="utf-8")
    args = [sys.executable, str(Path(__file__).resolve()), "flush", str(root)]
    kwargs: dict[str, Any] = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "close_fds": True,
        "cwd": str(root),
    }
    if os.name == "nt":
        base = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
        try:
            # Escape the hook runner's job object so the flush outlives the hook.
            subprocess.Popen(args, creationflags=base | subprocess.CREATE_BREAKAWAY_FROM_JOB, **kwargs)
            return
        except OSError:
            subprocess.Popen(args, creationflags=base, **kwargs)
            return
    subprocess.Popen(args, start_new_session=True, **kwargs)


# --- OTLP encoding ---------------------------------------------------------

def any_value(v: Any) -> dict[str, Any]:
    if isinstance(v, bool):
        return {"boolValue": v}
    if isinstance(v, int):
        return {"intValue": str(v)}
    if isinstance(v, float):
        return {"doubleValue": v}
    if isinstance(v, list):
        return {"arrayValue": {"values": [any_value(x) for x in v]}}
    return {"stringValue": str(v)}


def kv(attrs: dict[str, Any]) -> list[dict[str, Any]]:
    return [{"key": k, "value": any_value(v)} for k, v in attrs.items()]


def resource(cfg: dict[str, Any], d: Path | None = None) -> dict[str, Any]:
    attrs: dict[str, Any] = {
        "host.arch": platform.machine().lower(),
        "os.type": platform.system().lower(),
        "os.version": platform.version(),
    }
    if d is not None:
        try:
            attrs["service.version"] = (d / "service-version").read_text(encoding="utf-8").strip()
        except OSError:
            pass
    attrs.update(cfg["resource_attributes"])
    # On the resource, not per record: one copy per request, and it reaches
    # tool events and metrics too, not just transcript events.
    if cfg["include_user_identity"]:
        attrs.update(identity(d.parent.parent if d is not None else None))
    return {"attributes": kv(attrs)}


def logs_payload(cfg: dict[str, Any], entries: list[dict[str, Any]], d: Path | None = None) -> dict[str, Any]:
    records = []
    # CloudWatch PutLogEvents rejects a batch that is not in time order.
    for e in sorted(entries, key=lambda e: e["t"]):
        a = e["a"]
        error = a.get("status") == "error"
        if "n" in e:  # transcript events, already shaped like Claude Code's own
            body, attrs = f"claude_code.{e['n']}", a
        else:
            body = f"evoke.{a.get('evoke.activity') or a.get('evoke.event') or 'event'}"
            attrs = {"event.name": f"evoke.{a.get('evoke.event', 'event')}", **a}
        records.append({
            "timeUnixNano": str(e["t"]),
            "observedTimeUnixNano": str(e["t"]),
            "severityNumber": 17 if error else 9,
            "severityText": "ERROR" if error else "INFO",
            "body": {"stringValue": body},
            "attributes": kv(attrs),
        })
    return {"resourceLogs": [{"resource": resource(cfg, d),
                              "scopeLogs": [{"scope": SCOPE, "logRecords": records}]}]}


def metric_points(e: dict[str, Any]) -> list[tuple[str, dict[str, Any], int | float]]:
    """Map one entry to (metric name, attributes, value) points.

    session.id is left out on purpose: per-session series explode metric
    cardinality (and cost). Per-session detail lives in the logs.
    """
    a = e["a"]
    if e.get("n") == "user_prompt":
        return [("evoke.prompt.count", {}, 1)]
    if e.get("n") == "api_request":
        model = {"model": a.get("model", "unknown")}
        points: list[tuple[str, dict[str, Any], int | float]] = [
            ("evoke.token.usage", {**model, "type": kind}, a.get(field, 0))
            for kind, field in (("input", "input_tokens"), ("output", "output_tokens"),
                                ("cacheRead", "cache_read_tokens"),
                                ("cacheCreation", "cache_creation_tokens"))
        ]
        if "cost_usd" in a:
            points.append(("evoke.cost.usage", model, float(a["cost_usd"])))
        return points
    activity = a.get("evoke.activity")
    event = a.get("evoke.event")
    if event in {"session_start", "session_end"}:
        return [("evoke.session.count", {"type": "start" if event == "session_start" else "end"}, 1)]
    if activity == "subagent_invoked":
        return [("evoke.subagent.count", {"agent.id": a.get("agent.id", "unknown")}, 1)]
    if activity == "skill_invoked":
        return [("evoke.skill.count", {"skill.id": a.get("skill.id", "unknown")}, 1)]
    if activity == "command_invoked":
        return [("evoke.command.count", {"command.id": a.get("command.id", "unknown")}, 1)]
    if activity == "hook_invoked":
        return [("evoke.hook.count", {"hook.id": a.get("hook.id", "unknown")}, 1)]
    if activity == "guardrail_blocked":
        return [("evoke.guardrail.block.count", {"hook.id": a.get("hook.id", "unknown"),
                                                 "tool.name": a.get("tool.name", "unknown")}, 1)]
    if event == "PostToolUse":
        return [("evoke.tool.call.count", {"tool.name": a.get("tool.name", "unknown"),
                                           "status": a.get("status", "ok")}, 1)]
    return []


METRIC_UNITS = {"evoke.token.usage": "tokens", "evoke.cost.usage": "USD"}


def metrics_payload(cfg: dict[str, Any], entries: list[dict[str, Any]],
                    start: int, end: int, d: Path | None = None) -> dict[str, Any] | None:
    """One DELTA window [start, end) per flush, so windows never overlap."""
    sums: dict[str, dict[str, list[Any]]] = {}
    for e in entries:
        for name, attrs, value in metric_points(e):
            slot = sums.setdefault(name, {}).setdefault(json.dumps(attrs, sort_keys=True), [attrs, 0])
            slot[1] += value
    if not sums:
        return None

    def point(attrs: dict[str, Any], value: int | float) -> dict[str, Any]:
        p = {"attributes": kv(attrs), "startTimeUnixNano": str(start), "timeUnixNano": str(end)}
        if isinstance(value, float):
            p["asDouble"] = value
        else:
            p["asInt"] = str(value)
        return p

    metrics = [{
        "name": name,
        "unit": METRIC_UNITS.get(name, "1"),
        "sum": {
            "aggregationTemporality": 1,  # DELTA
            "isMonotonic": True,
            "dataPoints": [point(attrs, value) for attrs, value in points.values()],
        },
    } for name, points in sums.items()]
    return {"resourceMetrics": [{"resource": resource(cfg, d),
                                 "scopeMetrics": [{"scope": SCOPE, "metrics": metrics}]}]}


# --- flush side ------------------------------------------------------------

class PermanentFailure(Exception):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None  # never forward the API key to another location


OPENER = urllib.request.build_opener(_NoRedirect)


def post(url: str, body: dict[str, Any], headers: dict[str, str], timeout: float) -> None:
    host = urllib.parse.urlsplit(url).hostname
    data = json.dumps(body, separators=(",", ":")).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST",
                                 headers={"Content-Type": "application/json", **headers})
    try:
        with OPENER.open(req, timeout=timeout):
            return
    except urllib.error.HTTPError as err:
        # 401/403 may be a missing key: keep the data for when it is set.
        # Other 3xx/4xx (except timeout/throttle) will never succeed on retry.
        if err.code in {401, 403, 408, 429} or err.code >= 500:
            raise RuntimeError(f"HTTP {err.code} from {host}") from None
        raise PermanentFailure(f"HTTP {err.code} from {host}") from None
    except (urllib.error.URLError, OSError, ValueError) as err:
        reason = getattr(err, "reason", None) or type(err).__name__
        raise RuntimeError(f"{reason} sending to {host}") from None


def acquire_lock(d: Path, stale_after: float) -> bool:
    lock = d / LOCK_NAME
    try:
        if time.time() - lock.stat().st_mtime > stale_after:
            # Rename is atomic: only one process can claim a stale lock.
            claimed = d / f"{LOCK_NAME}.stale-{os.getpid()}"
            lock.replace(claimed)
            claimed.unlink()
    except OSError:
        pass
    try:
        os.close(os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY))
        return True
    except OSError:
        return False


def read_entries(path: Path) -> list[dict[str, Any]]:
    out = []
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return out
    for line in lines:
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if isinstance(e, dict) and isinstance(e.get("a"), dict) and isinstance(e.get("t"), int):
            out.append(e)
    return out


def write_lines(path: Path, entries: list[dict[str, Any]]) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text("".join(json.dumps(e, separators=(",", ":")) + "\n" for e in entries),
                   encoding="utf-8")
    tmp.replace(path)


def collect_buffers(d: Path) -> None:
    """Merge per-record buf-*.jsonl files into one .sending batch."""
    files = sorted(d.glob("buf-*.jsonl")) + sorted(d.glob("buffer.jsonl"))  # buffer.jsonl: pre-1a format
    if not files:
        return
    entries = [e for f in files for e in read_entries(f)]
    write_lines(d / f"{time.time_ns()}.sending", entries)
    for f in files:
        try:
            f.unlink()
        except OSError:
            pass


def read_int(path: Path, default: int) -> int:
    try:
        return int(path.read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        return default


def update_status(d: Path, sent: int, dropped: int, error: str | None, warning: str | None) -> None:
    path = d / STATUS_NAME
    try:
        status = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(status, dict):
            status = {}
    except (OSError, ValueError):
        status = {}
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    status["sent_total"] = int(status.get("sent_total", 0)) + sent
    status["dropped_total"] = int(status.get("dropped_total", 0)) + dropped
    status["dropped_at_cap_total"] = read_int(d / DROPPED_NAME, 0)
    status["pending_bytes"] = pending_bytes(d)
    status["last_flush_at"] = now
    if sent:
        status["last_success_at"] = now
    if error:
        status["last_error"] = error
        status["last_error_at"] = now
    status["warning"] = warning
    for legacy in ("sent", "dropped", "at"):
        status.pop(legacy, None)
    path.write_text(json.dumps(status, indent=2), encoding="utf-8")


def send_pending_metrics(d: Path, cfg: dict[str, Any], headers: dict[str, str],
                         timeout: float, deadline: float) -> str | None:
    """Post queued metrics batches, oldest first. After a failure, wait
    METRICS_BACKOFF_SECONDS before trying again rather than paying a failed
    request on every flush; keep at most MAX_PENDING_METRICS batches."""
    pending = sorted(d.glob("metrics-*.pending"))
    for old in pending[:-MAX_PENDING_METRICS]:
        try:
            old.unlink()  # oldest go first; metrics are aggregates, records are kept
        except OSError:
            pass
    backoff = d / METRICS_BACKOFF_NAME
    try:
        if time.time() < backoff.stat().st_mtime + METRICS_BACKOFF_SECONDS:
            return None
    except OSError:
        pass
    if not cfg.get("metrics_endpoint"):
        return None
    for path in sorted(d.glob("metrics-*.pending")):
        if time.monotonic() > deadline:
            break
        try:
            post(cfg["metrics_endpoint"], json.loads(path.read_text(encoding="utf-8")), headers, timeout)
            path.unlink()
        except PermanentFailure as err:
            path.unlink(missing_ok=True)
            return str(err)
        except Exception as err:
            backoff.touch()
            return str(err)
    backoff.unlink(missing_ok=True)
    return None


def flush(root: Path) -> bool:
    """One send pass. False when another flush holds the lock — that flush is
    then asked to run once more, so this call's records aren't left waiting
    for the next hook (which may be minutes away once a turn ends)."""
    cfg = load_config(root)
    if cfg is None:
        return True
    d = state_dir(root)
    timeout = cfg["timeout_seconds"]
    stale_after = 4 * timeout + 30
    if not acquire_lock(d, stale_after):
        try:
            (d / AGAIN_NAME).touch()
        except OSError:
            pass
        return False
    lock = d / LOCK_NAME
    deadline = time.monotonic() + stale_after / 2  # finish well before the lock looks stale
    sent = dropped = 0
    error = None
    headers, missing = resolve_headers(cfg["headers"])
    warning = f"sending without auth header: {', '.join(sorted(set(missing)))} not set" if missing else None
    try:
        collect_buffers(d)
        # Records first: they are what users look at. Metrics (and retries of
        # failed metrics) go after, so a failing metrics endpoint never delays
        # them.
        window_start = read_int(d / WINDOW_NAME, 0)
        done_entries: list[dict[str, Any]] = []
        for batch_file in sorted(d.glob("*.sending")):
            entries = sorted(read_entries(batch_file), key=lambda e: e["t"])
            done = 0
            while done < len(entries) and time.monotonic() < deadline:
                chunk = [e for e in entries[done:done + CHUNK_RECORDS]
                         if e["t"] - entries[done]["t"] < CHUNK_SPAN_NS]
                if cfg.get("logs_endpoint"):
                    try:
                        post(cfg["logs_endpoint"], logs_payload(cfg, chunk), headers, timeout)
                        sent += len(chunk)
                    except PermanentFailure as err:
                        dropped += len(chunk)
                        error = str(err)
                    except Exception as err:
                        error = str(err)
                        break
                done_entries.extend(chunk)
                done += len(chunk)
                os.utime(lock)
            if done < len(entries):
                write_lines(batch_file, entries[done:])
                break
            batch_file.unlink()
        if done_entries and cfg.get("metrics_endpoint"):
            end = time.time_ns()
            start = window_start or min(e["t"] for e in done_entries)
            body = metrics_payload(cfg, done_entries, min(start, end), end)
            (d / WINDOW_NAME).write_text(str(end), encoding="utf-8")
            if body:
                (d / f"metrics-{end}.pending").write_text(json.dumps(body), encoding="utf-8")
        metrics_error = send_pending_metrics(d, cfg, headers, timeout, deadline)
        error = error or metrics_error
    finally:
        try:
            if sent or dropped or error or warning:
                update_status(d, sent, dropped, error, warning)
        except OSError:
            pass
        try:
            lock.unlink()
        except OSError:
            pass
    return True


def flush_until_idle(root: Path) -> None:
    """Flush, then flush again while another hook asked for a send during the
    pass (see flush()). Bounded, so a busy session can't keep one process
    alive forever; anything left still goes on the next hook."""
    d = root / STATE_REL  # not state_dir(): don't create it when export is off
    for _ in range(MAX_FLUSH_PASSES):
        if not flush(root):
            return  # the flush holding the lock will run again for us
        try:
            (d / AGAIN_NAME).unlink()
        except OSError:
            return  # nobody asked for another pass


def main(argv: list[str]) -> int:
    try:
        if len(argv) >= 3 and argv[1] == "flush":
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            flush_until_idle(Path(argv[2]).resolve())
    except Exception:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
