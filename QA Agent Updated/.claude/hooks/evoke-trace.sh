#!/usr/bin/env bash
# Evoke observability launcher. Never blocks. Never writes to stdout/stderr.
#
# Picks a runtime once per project and remembers it in .agent/logs/.runtime:
#   1. Python 3 on PATH (or EVOKE_TRACE_PYTHON)          -> evoke_trace.py
#   2. Node 18+ on PATH (or AGENT_KIT_NODE), or the private copy in
#      ${AGENT_KIT_HOME:-~/.agent-kit}/runtime/             -> evoke_trace.mjs
#   3. Neither: the event is saved to .agent/logs/.spool.jsonl and
#      agent-kit-node.sh fetches the private Node in the background, once per
#      machine. The first hook after it lands replays the saved events.
#      AGENT_KIT_NO_NODE_DOWNLOAD=1 turns the download off.
set -u
EVENT="${1:-tool:after}"
payload="$(cat)"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${CLAUDE_PROJECT_DIR:-$(git -C "$HERE" rev-parse --show-toplevel 2>/dev/null || pwd)}"
AK_HOME="${AGENT_KIT_HOME:-$HOME/.agent-kit}"
# Git Bash skips its automatic path conversion for args containing an apostrophe.
if command -v cygpath >/dev/null 2>&1; then
  HERE="$(cygpath -m "$HERE")"; ROOT="$(cygpath -m "$ROOT")"; AK_HOME="$(cygpath -m "$AK_HOME")"
fi
LOGS="$ROOT/.agent/logs"
RT_CACHE="$LOGS/.runtime"
PY_CACHE="$LOGS/.python" # also read by rule-notice.sh
ERR_LOG="$LOGS/hook-errors.log"
NODE_VERSION="24.22.2" # keep in step with agent-kit-node.sh and agent-kit-node.ps1
AK_NODE_DIR="$AK_HOME/runtime/node-v$NODE_VERSION"
if [ -f "$AK_NODE_DIR/node.exe" ]; then AK_NODE="$AK_NODE_DIR/node.exe"; else AK_NODE="$AK_NODE_DIR/bin/node"; fi

# Failures go to .agent/logs/hook-errors.log, never to the session: the hook
# still exits 0, so "hook success" alone does not mean a record was written.
hook_error() {
  mkdir -p "$LOGS" 2>/dev/null
  printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null)" "$EVENT" "$1" >>"$ERR_LOG" 2>/dev/null
}

# A runtime works when it starts (Windows' python.exe store stub does not) and,
# for Node, is 18 or newer (global fetch).
works() {
  case "$1" in
    python) "$2" -c "" >/dev/null 2>&1 ;;
    node) "$2" -e "process.exit(+process.versions.node.split('.')[0]>=18?0:1)" >/dev/null 2>&1 ;;
    *) return 1 ;;
  esac
}

KIND=""; RT=""
if [ -r "$RT_CACHE" ]; then
  line="$(cat "$RT_CACHE" 2>/dev/null)"
  KIND="${line%% *}"; RT="${line#* }"
elif [ -r "$PY_CACHE" ]; then
  KIND="python"; RT="$(cat "$PY_CACHE" 2>/dev/null)"
fi
if [ -z "$KIND" ] || [ -z "$RT" ] || ! works "$KIND" "$RT"; then
  KIND=""; RT=""
  for c in "${EVOKE_TRACE_PYTHON:-}" python3 python py; do
    [ -z "$c" ] && continue
    if command -v "$c" >/dev/null 2>&1 && works python "$c"; then KIND="python"; RT="$c"; break; fi
  done
  if [ -z "$KIND" ]; then
    for c in "${AGENT_KIT_NODE:-}" node "$AK_NODE"; do
      [ -z "$c" ] && continue
      if { command -v "$c" >/dev/null 2>&1 || [ -f "$c" ]; } && works node "$c"; then KIND="node"; RT="$c"; break; fi
    done
  fi
  if [ -n "$KIND" ]; then
    mkdir -p "$LOGS" 2>/dev/null
    printf '%s %s' "$KIND" "$RT" >"$RT_CACHE" 2>/dev/null
    [ "$KIND" = "python" ] && printf '%s' "$RT" >"$PY_CACHE" 2>/dev/null
  fi
fi

# Telemetry export is on: the same test evoke_otel.py's load_config makes, on
# the first otel-env.json found. Without it there is nothing to send, so no
# Node is fetched for this project.
telemetry_on() {
  case "$(printf '%s' "${TELEMETRY_EXPORT_DISABLED:-}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')" in
    1 | true | yes) return 1 ;;
  esac
  for d in .claude .cursor .github; do
    cfg="$ROOT/$d/otel-env.json"
    [ -f "$cfg" ] || continue
    grep -Eq '"enabled"[[:space:]]*:[[:space:]]*false' "$cfg" 2>/dev/null && return 1
    grep -Eq '"(logs|metrics)_endpoint"[[:space:]]*:[[:space:]]*"[^"]' "$cfg" 2>/dev/null
    return
  done
  return 1
}

if [ -z "$KIND" ] && ! telemetry_on; then
  hook_error "no working Python or Node 18+ found; install one, or set EVOKE_TRACE_PYTHON / AGENT_KIT_NODE (no Node is fetched: telemetry is off)"
  exit 0
fi

if [ -z "$KIND" ]; then
  # Keep the event for later (capped at 5 MB). JSON never holds a raw newline
  # inside a string, so dropping them leaves the payload intact on one line.
  mkdir -p "$LOGS" 2>/dev/null
  SPOOL="$LOGS/.spool.jsonl"
  size=0
  [ -f "$SPOOL" ] && size="$(wc -c <"$SPOOL" 2>/dev/null | tr -d ' ')"
  body="$(printf '%s' "$payload" | tr -d '\r\n')"
  if [ "${size:-0}" -lt 5242880 ] && [ -n "$(printf '%s' "$body" | tr -d '[:space:]')" ]; then
    printf '{"ts":"%s","event":"%s","payload":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null)" "$EVENT" "$body" >>"$SPOOL" 2>/dev/null
  fi
  if [ "${AGENT_KIT_NO_NODE_DOWNLOAD:-}" = "1" ]; then
    hook_error "no working Python or Node 18+ found and the Node download is off (AGENT_KIT_NO_NODE_DOWNLOAD=1); install one, or set EVOKE_TRACE_PYTHON / AGENT_KIT_NODE"
  elif [ -f "$HERE/agent-kit-node.sh" ]; then
    # Detached, every stream closed, so the hook returns at once.
    if command -v setsid >/dev/null 2>&1; then
      setsid bash "$HERE/agent-kit-node.sh" "$ERR_LOG" </dev/null >/dev/null 2>&1 &
    else
      nohup bash "$HERE/agent-kit-node.sh" "$ERR_LOG" </dev/null >/dev/null 2>&1 &
    fi
  else
    hook_error "no working Python or Node 18+ found; install one, or set EVOKE_TRACE_PYTHON / AGENT_KIT_NODE"
  fi
  exit 0
fi

if [ "$KIND" = "python" ]; then SCRIPT="evoke_trace.py"; else SCRIPT="evoke_trace.mjs"; fi
printf '%s' "$payload" | "$RT" "$HERE/$SCRIPT" "$EVENT" "$ROOT" >/dev/null 2>>"$ERR_LOG"
rc=$?
[ "$rc" -ne 0 ] && hook_error "$SCRIPT exited $rc using $RT"
exit 0
