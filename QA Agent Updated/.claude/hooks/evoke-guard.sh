#!/usr/bin/env bash
# Evoke guardrail runner. The guardrail's verdict passes through unchanged;
# a block (exit 2) is also logged to the audit trail, best effort.
# Usage: evoke-guard.sh <script> <id> [claude|copilot|cursor] [matcher]
SCRIPT="${1:?guardrail script}"
ID="${2:-unknown}"
FORMAT="${3:-claude}"
MATCH="${4:-}"
payload="$(cat)"
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ "$FORMAT" != "claude" ]; then
  PY=""
  for c in "${EVOKE_TRACE_PYTHON:-}" python3 python py; do
    [ -z "$c" ] && continue
    if command -v "$c" >/dev/null 2>&1 && "$c" -c "" >/dev/null 2>&1; then PY="$c"; break; fi
  done
  tool=""
  if [ -n "$PY" ]; then
    norm="$(printf '%s' "$payload" | "$PY" "$HERE/guard_adapter.py" normalize "$FORMAT" 2>/dev/null)"
    if [ -n "$norm" ]; then
      tool="$(printf '%s\n' "$norm" | sed -n '1p')"
      payload="$(printf '%s\n' "$norm" | sed -n '2p')"
    fi
  fi
  if [ -n "$MATCH" ] && [ "$MATCH" != "*" ] && [ -n "$tool" ]; then
    [[ "$tool" =~ ^($MATCH)$ ]] || exit 0
  fi
  reason="$( { printf '%s' "$payload" | bash "$HERE/$SCRIPT" >/dev/null; } 2>&1 )"
  code=$?
  [ "$code" -eq 2 ] || exit 0
  if [ -f "$HERE/evoke-trace.sh" ]; then
    printf '%s' "$payload" | EVOKE_GUARD_ID="$ID" EVOKE_GUARD_REASON="$reason" \
      bash "$HERE/evoke-trace.sh" guardrail:blocked >/dev/null 2>&1
  fi
  if [ -n "$PY" ]; then
    EVOKE_GUARD_REASON="$reason" "$PY" "$HERE/guard_adapter.py" deny "$FORMAT"
  else
    r="$(printf '%s' "$reason" | tr '\n\r\t"' '    ' | tr -d '\\')"
    if [ "$FORMAT" = "cursor" ]; then
      printf '{"permission":"deny","user_message":"%s","agent_message":"%s"}\n' "$r" "$r"
    else
      printf '{"permissionDecision":"deny","permissionDecisionReason":"%s","hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s"}}\n' "$r" "$r"
    fi
  fi
  exit 0
fi
if ! ERRF="$(mktemp 2>/dev/null)"; then
  printf '%s' "$payload" | bash "$HERE/$SCRIPT"
  exit $?
fi
printf '%s' "$payload" | bash "$HERE/$SCRIPT" 2>"$ERRF"
code=$?
reason="$(cat "$ERRF" 2>/dev/null)"
rm -f "$ERRF" 2>/dev/null
[ -n "$reason" ] && printf '%s\n' "$reason" >&2
if [ "$code" -eq 2 ] && [ -f "$HERE/evoke-trace.sh" ]; then
  printf '%s' "$payload" | EVOKE_GUARD_ID="$ID" EVOKE_GUARD_REASON="$reason" \
    bash "$HERE/evoke-trace.sh" guardrail:blocked >/dev/null 2>&1
fi
exit "$code"
