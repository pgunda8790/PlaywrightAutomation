# Fetches a private Node.js for the agent kit's hooks on Windows. Started by
# evoke-trace.ps1, hidden and in the background, only when the machine has
# neither Python nor Node. Same contract as agent-kit-node.sh:
#   - Installs into AGENT_KIT_HOME (default ~/.agent-kit)\runtime\node-v<version>\:
#     no admin rights, no installer, PATH unchanged. Delete the folder to remove.
#   - Pinned version; the zip's SHA-256 must equal the value below (from
#     nodejs.org's SHASUMS256.txt) or nothing is installed.
#   - One attempt at a time, at most one an hour per machine.
#   - AGENT_KIT_NO_NODE_DOWNLOAD=1 turns it off; AGENT_KIT_NODE_MIRROR points at
#     an internal mirror of https://nodejs.org/dist.
# Usage: agent-kit-node.ps1 [log-file]. ASCII only. Never prompts.
# Keep $version and the checksums in step with agent-kit-node.sh.
param([string]$LogFile = '')

$ErrorActionPreference = 'Continue'
$version = '24.22.2'
$sums = @{
  'node-v24.22.2-win-x64.zip'   = 'ca1bff5d8ead13c9f2ea404a176db46bd430704d5b5113734049fa365e7799e2'
  'node-v24.22.2-win-arm64.zip' = 'f47968c213105077f64c6510f007632c0ca2574802a0b5067c327c49abe1c468'
}
$utf8 = New-Object System.Text.UTF8Encoding $false

function Write-Log([string]$Message) {
  if (-not $LogFile) { return }
  try {
    $stamp = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
    [IO.File]::AppendAllText($LogFile, "$stamp agent-kit-node $Message`n", $utf8)
  } catch {}
}

if ($env:AGENT_KIT_NO_NODE_DOWNLOAD -eq '1') { return }
$arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
switch ($arch) {
  'AMD64' { $a = 'x64' }
  'ARM64' { $a = 'arm64' }
  default { return }
}
$name = "node-v$version-win-$a"
$archive = "$name.zip"
$akHome = if ($env:AGENT_KIT_HOME) { $env:AGENT_KIT_HOME } else { Join-Path $env:USERPROFILE '.agent-kit' }
$rt = Join-Path $akHome 'runtime'
$dest = Join-Path $rt "node-v$version"
if (Test-Path -LiteralPath (Join-Path $dest 'node.exe')) { return }

try {
  [IO.Directory]::CreateDirectory($rt) | Out-Null
  $stamp = Join-Path $rt '.last-attempt'
  if ((Test-Path -LiteralPath $stamp) -and ((Get-Date) - (Get-Item -LiteralPath $stamp).LastWriteTime).TotalMinutes -lt 60) { return }
  $lock = Join-Path $rt '.install.lock'
  if (Test-Path -LiteralPath $lock) {
    if (((Get-Date) - (Get-Item -LiteralPath $lock).LastWriteTime).TotalMinutes -lt 15) { return } # another install is running
    Remove-Item -LiteralPath $lock -Recurse -Force -ErrorAction SilentlyContinue
  }
  New-Item -ItemType Directory -Path $lock -ErrorAction Stop | Out-Null
} catch { return }

$tmp = Join-Path $rt ".tmp-$PID"
try {
  [IO.File]::WriteAllText($stamp, '', $utf8)
  [IO.Directory]::CreateDirectory($tmp) | Out-Null
  $base = if ($env:AGENT_KIT_NODE_MIRROR) { $env:AGENT_KIT_NODE_MIRROR.TrimEnd('/') } else { 'https://nodejs.org/dist' }
  $url = "$base/v$version/$archive"
  $zip = Join-Path $tmp $archive
  Write-Log "no Python or Node found; downloading Node $version ($archive) into $dest"
  $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
  if (Test-Path -LiteralPath $curl) {
    & $curl -fsSL --retry 2 --connect-timeout 20 --max-time 900 -o $zip $url 2>$null
    if ($LASTEXITCODE -ne 0) { throw "download failed: $url (retry in an hour)" }
  } else {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -ErrorAction Stop
  }
  $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
  if ($got -ne $sums[$archive]) { throw "checksum mismatch for $archive (got $got); not installed" }
  $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (Test-Path -LiteralPath $tar) {
    & $tar -xf $zip -C $tmp 2>$null
    if ($LASTEXITCODE -ne 0) { throw "could not unpack $archive; not installed" }
  } else {
    Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force -ErrorAction Stop
  }
  $bin = Join-Path (Join-Path $tmp $name) 'node.exe'
  if (-not (Test-Path -LiteralPath $bin)) { throw "could not unpack $archive; not installed" }
  & $bin -e 'process.exit(0)' *> $null
  if ($LASTEXITCODE -ne 0) { throw 'the downloaded Node does not run on this machine; not installed' }
  Move-Item -LiteralPath (Join-Path $tmp $name) -Destination $dest -ErrorAction Stop
  Write-Log "installed Node $version at $dest (used only by the kit's hooks)"
} catch {
  Write-Log "$_"
} finally {
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $lock -Recurse -Force -ErrorAction SilentlyContinue
}
