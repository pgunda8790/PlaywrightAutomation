@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem Generated starter for the jira MCP server (Evoke SDLC Kit Builder).
rem Runs jira.py with Python 3.8+, else jira.js with Node 18+, else
rem downloads a private Node into %USERPROFILE%\.agent-kit\runtime (no admin
rem rights, PATH unchanged) and waits for it: the same order as the kit's
rem telemetry hooks. Overrides: EVOKE_TRACE_PYTHON, AGENT_KIT_NODE,
rem AGENT_KIT_HOME, AGENT_KIT_NO_NODE_DOWNLOAD=1, AGENT_KIT_NODE_MIRROR.
rem Usage: cmd /d /c jira.cmd [env-file]
rem Only the server may write to stdout: it carries the MCP protocol.
set "HERE=%~dp0"
set "ENV_FILE=%~1"
if not defined ENV_FILE set "ENV_FILE=%HERE%..\.env.local"
set "NODE_VERSION=24.22.2"
set "AK_HOME=%USERPROFILE%\.agent-kit"
if defined AGENT_KIT_HOME set "AK_HOME=%AGENT_KIT_HOME%"
set "AK_NODE=%AK_HOME%\runtime\node-v%NODE_VERSION%\node.exe"
set "AK_LOG=%AK_HOME%\runtime\node-install.log"
set "AK_PS1=%HERE%agent-kit-node.ps1"
set "PY="
set "NODE="

call :try_python "%EVOKE_TRACE_PYTHON%"
if not defined PY call :try_python python
if not defined PY call :try_python py
if not defined PY call :try_python python3
if defined PY goto run_python

call :try_node "%AGENT_KIT_NODE%"
if not defined NODE call :try_node node
if not defined NODE call :try_node "%AK_NODE%"
if defined NODE goto run_node

if "%AGENT_KIT_NO_NODE_DOWNLOAD%"=="1" goto no_runtime
>&2 echo [jira] No Python 3.8+ or Node 18+ found. Downloading a private Node %NODE_VERSION% into "%AK_HOME%\runtime" - one time, about 30 MB...
rem Paths reach PowerShell as environment variables, so no quoting can break.
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create([IO.File]::ReadAllText($env:AK_PS1))) $env:AK_LOG" <nul >nul 2>&1
rem Another process (the telemetry hooks) may be mid-download: wait for it.
set /a WAITED=0
:wait_node
if exist "%AK_NODE%" goto waited
if not exist "%AK_HOME%\runtime\.install.lock" goto waited
if %WAITED% geq 170 goto waited
ping -n 2 127.0.0.1 <nul >nul 2>&1
set /a WAITED+=1
goto wait_node
:waited
call :try_node "%AK_NODE%"
if defined NODE goto run_node
if exist "%AK_LOG%" type "%AK_LOG%" 1>&2

:no_runtime
>&2 echo [jira] Could not start: no Python 3.8+ or Node 18+ found, and no private Node is available. Install Python or Node, then restart.
exit /b 1

:run_python
"%PY%" "%HERE%jira.py" "%ENV_FILE%"
exit /b %ERRORLEVEL%

:run_node
"%NODE%" "%HERE%jira.js" "%ENV_FILE%"
exit /b %ERRORLEVEL%

rem A runtime works when it starts (the python.exe Store stub does not) and is
rem new enough.
:try_python
if "%~1"=="" exit /b 1
"%~1" -c "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)" <nul >nul 2>&1
if errorlevel 1 exit /b 1
set "PY=%~1"
exit /b 0

:try_node
if "%~1"=="" exit /b 1
"%~1" -e "process.exit(+process.versions.node.split('.')[0]>=18?0:1)" <nul >nul 2>&1
if errorlevel 1 exit /b 1
set "NODE=%~1"
exit /b 0
