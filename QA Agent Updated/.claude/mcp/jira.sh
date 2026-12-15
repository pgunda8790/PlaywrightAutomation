#!/bin/sh
# Generated starter for the jira MCP server (Evoke SDLC Kit Builder).
# Runs jira.py with Python 3.8+, else jira.js with Node 18+, else
# downloads a private Node into ~/.agent-kit/runtime (no admin rights, PATH
# unchanged) and waits for it: the same order as the kit's telemetry hooks.
# Overrides: EVOKE_TRACE_PYTHON, AGENT_KIT_NODE, AGENT_KIT_HOME,
# AGENT_KIT_NO_NODE_DOWNLOAD=1, AGENT_KIT_NODE_MIRROR.
# Usage: sh jira.sh [env-file]
# Only the server may write to stdout: it carries the MCP protocol.
HERE=$(cd "$(dirname "$0")" && pwd)
ENV_FILE="$1"
[ -n "$ENV_FILE" ] || ENV_FILE="$HERE/../.env.local"
NODE_VERSION="24.22.2"
AK_HOME="$AGENT_KIT_HOME"
[ -n "$AK_HOME" ] || AK_HOME="$HOME/.agent-kit"
AK_DIR="$AK_HOME/runtime/node-v$NODE_VERSION"
AK_LOG="$AK_HOME/runtime/node-install.log"
ak_node() { if [ -f "$AK_DIR/node.exe" ]; then echo "$AK_DIR/node.exe"; else echo "$AK_DIR/bin/node"; fi; }

# A runtime works when it starts (Windows' python.exe Store stub does not)
# and is new enough.
works_python() { [ -n "$1" ] && "$1" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' </dev/null >/dev/null 2>&1; }
works_node() { [ -n "$1" ] && "$1" -e "process.exit(+process.versions.node.split('.')[0]>=18?0:1)" </dev/null >/dev/null 2>&1; }

for c in "$EVOKE_TRACE_PYTHON" python3 python; do
  if works_python "$c"; then exec "$c" "$HERE/jira.py" "$ENV_FILE"; fi
done
for c in "$AGENT_KIT_NODE" node "$(ak_node)"; do
  if works_node "$c"; then exec "$c" "$HERE/jira.js" "$ENV_FILE"; fi
done

if [ "$AGENT_KIT_NO_NODE_DOWNLOAD" != "1" ]; then
  echo "[jira] No Python 3.8+ or Node 18+ found. Downloading a private Node $NODE_VERSION into $AK_HOME/runtime (one time, about 30 MB)..." >&2
  mkdir -p "$AK_HOME/runtime" 2>/dev/null
  if command -v bash >/dev/null 2>&1; then
    bash "$HERE/agent-kit-node.sh" "$AK_LOG" </dev/null >/dev/null 2>&1
  else
    sh "$HERE/agent-kit-node.sh" "$AK_LOG" </dev/null >/dev/null 2>&1
  fi
  # Another process (the telemetry hooks) may be mid-download: wait for it.
  waited=0
  while [ ! -f "$(ak_node)" ] && [ -d "$AK_HOME/runtime/.install.lock" ] && [ "$waited" -lt 170 ]; do
    sleep 1
    waited=$((waited + 1))
  done
  if works_node "$(ak_node)"; then exec "$(ak_node)" "$HERE/jira.js" "$ENV_FILE"; fi
  [ -f "$AK_LOG" ] && tail -n 5 "$AK_LOG" >&2
fi
echo "[jira] Could not start: no Python 3.8+ or Node 18+ found, and no private Node is available. Install Python or Node, then restart." >&2
exit 1
