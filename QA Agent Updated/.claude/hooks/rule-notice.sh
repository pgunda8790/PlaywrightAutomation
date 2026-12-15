#!/usr/bin/env bash
# Evoke rule notice launcher (Claude Code). Never blocks.
set -u
MODE="${1:-notify}"
payload="$(cat)"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${CLAUDE_PROJECT_DIR:-$(git -C "$HERE" rev-parse --show-toplevel 2>/dev/null || pwd)}"
if command -v cygpath >/dev/null 2>&1; then
  HERE="$(cygpath -m "$HERE")"; ROOT="$(cygpath -m "$ROOT")"
fi
PY_CACHE="$ROOT/.agent/logs/.python"
PY=""; [ -r "$PY_CACHE" ] && PY="$(cat "$PY_CACHE" 2>/dev/null)"
if [ -z "$PY" ] || ! "$PY" -c "" >/dev/null 2>&1; then
  PY=""
  for c in "${EVOKE_TRACE_PYTHON:-}" python3 python py; do
    [ -z "$c" ] && continue
    if command -v "$c" >/dev/null 2>&1 && "$c" -c "" >/dev/null 2>&1; then PY="$c"; break; fi
  done
fi
[ -z "$PY" ] && exit 0
printf '%s' "$payload" | "$PY" "$HERE/rule_notice.py" "$MODE" "$ROOT" 2>/dev/null
exit 0
