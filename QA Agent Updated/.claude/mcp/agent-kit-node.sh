#!/usr/bin/env bash
# Fetches a private Node.js for the agent kit's hooks. Run by evoke-trace.sh,
# in the background, only when the machine has neither Python nor Node.
#
#   - Installs into ${AGENT_KIT_HOME:-~/.agent-kit}/runtime/node-v<version>/:
#     no admin rights, no installer, PATH unchanged. Delete the folder to remove.
#   - Pinned version. The archive's SHA-256 must equal the value below (from
#     nodejs.org's SHASUMS256.txt) or nothing is installed.
#   - One attempt at a time, at most one an hour per machine.
#   - AGENT_KIT_NO_NODE_DOWNLOAD=1 turns it off. AGENT_KIT_NODE_MIRROR points at
#     an internal mirror of https://nodejs.org/dist (the same checksums apply).
#
# Usage: agent-kit-node.sh [log-file]. Never prompts. Always exits 0.
# Keep VERSION and the checksums in step with agent-kit-node.ps1 and the
# NODE_VERSION in evoke-trace.sh.
set -u
LOG="${1:-/dev/null}"
VERSION="24.22.2"
log() { printf '%s agent-kit-node %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null)" "$1" >>"$LOG" 2>/dev/null; }
[ "${AGENT_KIT_NO_NODE_DOWNLOAD:-}" = "1" ] && exit 0

case "$(uname -s 2>/dev/null)" in
  Linux*) os="linux" ;;
  Darwin*) os="darwin" ;;
  MINGW* | MSYS* | CYGWIN*) os="win" ;;
  *) exit 0 ;;
esac
if [ "$os" = "win" ]; then
  case "${PROCESSOR_ARCHITEW6432:-${PROCESSOR_ARCHITECTURE:-}}" in
    AMD64) arch="x64" ;;
    ARM64) arch="arm64" ;;
    *) exit 0 ;;
  esac
  name="node-v$VERSION-win-$arch"; archive="$name.zip"
else
  case "$(uname -m 2>/dev/null)" in
    x86_64 | amd64) arch="x64" ;;
    arm64 | aarch64) arch="arm64" ;;
    *) exit 0 ;;
  esac
  name="node-v$VERSION-$os-$arch"; archive="$name.tar.gz"
fi
case "$archive" in
  node-v24.22.2-win-x64.zip) sum="ca1bff5d8ead13c9f2ea404a176db46bd430704d5b5113734049fa365e7799e2" ;;
  node-v24.22.2-win-arm64.zip) sum="f47968c213105077f64c6510f007632c0ca2574802a0b5067c327c49abe1c468" ;;
  node-v24.22.2-darwin-x64.tar.gz) sum="d5e336d588c45be0c37dbd52cc29895593009ca4997a77a1fd02815131ed0e52" ;;
  node-v24.22.2-darwin-arm64.tar.gz) sum="aa9549349e47dffaa42dcf95d6e06ade8c4bdafc980979883b88767670df385a" ;;
  node-v24.22.2-linux-x64.tar.gz) sum="361718c444e49af2ca5a110c83ba6a8901143f23ab285ebbef0341f391f482a9" ;;
  node-v24.22.2-linux-arm64.tar.gz) sum="95c264150aceb7f3437a29fd6984924f5f8d1511ea3cbd6c508b83f6c555dae2" ;;
  *) exit 0 ;;
esac

AK_HOME="${AGENT_KIT_HOME:-$HOME/.agent-kit}"
RTD="$AK_HOME/runtime"
DEST="$RTD/node-v$VERSION"
{ [ -f "$DEST/node.exe" ] || [ -f "$DEST/bin/node" ]; } && exit 0
mkdir -p "$RTD" 2>/dev/null || exit 0

STAMP="$RTD/.last-attempt"
if [ -f "$STAMP" ] && [ -z "$(find "$STAMP" -mmin +60 2>/dev/null)" ]; then exit 0; fi
LOCK="$RTD/.install.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  [ -n "$(find "$LOCK" -maxdepth 0 -mmin +15 2>/dev/null)" ] || exit 0 # another install is running
  rm -rf "$LOCK" 2>/dev/null
  mkdir "$LOCK" 2>/dev/null || exit 0
fi
TMP="$RTD/.tmp-$$"
trap 'rm -rf "$TMP" "$LOCK" 2>/dev/null' EXIT
touch "$STAMP" 2>/dev/null
mkdir -p "$TMP" 2>/dev/null || exit 0

if ! command -v curl >/dev/null 2>&1; then
  log "curl not found; install Python 3 or Node 18+ for kit telemetry"
  exit 0
fi
BASE="${AGENT_KIT_NODE_MIRROR:-https://nodejs.org/dist}"
log "no Python or Node found; downloading Node $VERSION ($archive) into $DEST"
if ! curl -fsSL --retry 2 --connect-timeout 20 --max-time 900 -o "$TMP/$archive" "$BASE/v$VERSION/$archive"; then
  log "download failed: $BASE/v$VERSION/$archive (retry in an hour)"
  exit 0
fi

if command -v sha256sum >/dev/null 2>&1; then
  got="$(sha256sum "$TMP/$archive" | cut -d' ' -f1 | tr -d '\\')"
elif command -v shasum >/dev/null 2>&1; then
  got="$(shasum -a 256 "$TMP/$archive" | cut -d' ' -f1)"
else
  log "no sha256sum or shasum to verify the download; not installed"
  exit 0
fi
if [ "$got" != "$sum" ]; then
  log "checksum mismatch for $archive (got $got); not installed"
  exit 0
fi

if [ "$os" = "win" ]; then
  # Windows' own tar.exe reads zip files; Git Bash's GNU tar does not.
  SYS_TAR="$(cygpath -u "${SYSTEMROOT:-C:\\Windows}" 2>/dev/null)/System32/tar.exe"
  if [ -f "$SYS_TAR" ]; then
    (cd "$TMP" && "$SYS_TAR" -xf "$archive") >/dev/null 2>&1
  elif command -v unzip >/dev/null 2>&1; then
    unzip -q "$TMP/$archive" -d "$TMP" >/dev/null 2>&1
  else
    powershell.exe -NoProfile -NonInteractive -Command \
      "Expand-Archive -LiteralPath '$(cygpath -w "$TMP/$archive")' -DestinationPath '$(cygpath -w "$TMP")'" >/dev/null 2>&1
  fi
  bin="$TMP/$name/node.exe"
else
  tar -xzf "$TMP/$archive" -C "$TMP" >/dev/null 2>&1
  bin="$TMP/$name/bin/node"
fi
if [ ! -f "$bin" ]; then
  log "could not unpack $archive; not installed"
  exit 0
fi
if ! "$bin" -e "" >/dev/null 2>&1; then
  log "the downloaded Node does not run on this machine; not installed"
  exit 0
fi
if ! mv "$TMP/$name" "$DEST" 2>/dev/null; then
  log "could not move Node into $DEST"
  exit 0
fi
log "installed Node $VERSION at $DEST (used only by the kit's hooks)"
exit 0
