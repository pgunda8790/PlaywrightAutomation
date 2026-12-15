# MCP Server Setup Guide

Your kit includes MCP (Model Context Protocol) server configurations that
connect your AI coding assistant to external tools. For this kit, the
config lives at `.mcp.json` (a top-level `mcpServers`
key) — project-scoped, not your global tool config — and unconfigured
servers reference credentials as `${VAR}` placeholders. Before those
work, you need to set the required environment variables.

> **Important:** `${VAR}` substitution reads the actual OS process
> environment of your IDE — not `.env.local` files. Set the variables
> as real user environment variables, then fully restart your IDE.

## Quick Start

Follow the steps below for each server you want to configure — set the
listed environment variables, then restart your IDE.

---

## Required Environment Variables

| Server | Variable | Secret | Description |
|--------|----------|--------|-------------|
| GitHub MCP | `GITHUB_TOKEN` | Yes | Personal Access Token (classic or fine-grained) from github.com/settings/tokens |
| GitHub MCP | `GITHUB_DEFAULT_OWNER` | No | Default org/user to scope operations to (optional) |
| Jira MCP | `JIRA_HOST` | No | Your Jira Cloud instance URL (without https://) |
| Jira MCP | `JIRA_EMAIL` | No | Your Atlassian account email |
| Jira MCP | `JIRA_API_TOKEN` | Yes | API token from id.atlassian.com → Security → Create and manage API tokens |
| Playwright MCP — Browser Automation | `PLAYWRIGHT_HEADLESS` | No | Run without a visible window — true or false (optional; left empty it runs headless on a machine with no display or in CI, otherwise shows the window) |
| Playwright MCP — Browser Automation | `PLAYWRIGHT_BROWSER` | No | Browser to drive — chrome, msedge, firefox or webkit (optional; left empty it uses your installed Chrome, then Edge, else downloads Chromium once) |

---

## GitHub MCP

**Generate credentials:** [GitHub Personal Access Tokens](https://github.com/settings/tokens)

> Classic PAT with `repo`, `read:org`, `workflow` scopes (or a fine-grained token). Also requires the `github-mcp-server` binary on PATH — see https://github.com/github/github-mcp-server/releases/latest.

### Environment variables

macOS/Linux — add to your shell profile (`~/.zshrc` or `~/.bashrc`):

```bash
export GITHUB_TOKEN="your-token-here"
export GITHUB_DEFAULT_OWNER="evoke"
```

Windows — set as *user* environment variables (PowerShell):

```powershell
[Environment]::SetEnvironmentVariable('GITHUB_TOKEN', 'your-token-here', 'User')
[Environment]::SetEnvironmentVariable('GITHUB_DEFAULT_OWNER', 'evoke', 'User')
```

- **`GITHUB_TOKEN`** 🔑 — Personal Access Token (classic or fine-grained) from github.com/settings/tokens
- **`GITHUB_DEFAULT_OWNER`** — Default org/user to scope operations to (optional)

---

## Jira MCP

**Generate credentials:** [Atlassian API Tokens](https://id.atlassian.com/manage-profile/security/api-tokens)

> Click "Create API token", name it "Claude Code MCP", copy immediately.

### Environment variables

macOS/Linux — add to your shell profile (`~/.zshrc` or `~/.bashrc`):

```bash
export JIRA_HOST="evoke.atlassian.net"
export JIRA_EMAIL="you@evoke.com"
export JIRA_API_TOKEN="your-token-here"
```

Windows — set as *user* environment variables (PowerShell):

```powershell
[Environment]::SetEnvironmentVariable('JIRA_HOST', 'evoke.atlassian.net', 'User')
[Environment]::SetEnvironmentVariable('JIRA_EMAIL', 'you@evoke.com', 'User')
[Environment]::SetEnvironmentVariable('JIRA_API_TOKEN', 'your-token-here', 'User')
```

- **`JIRA_HOST`** — Your Jira Cloud instance URL (without https://)
- **`JIRA_EMAIL`** — Your Atlassian account email
- **`JIRA_API_TOKEN`** 🔑 — API token from id.atlassian.com → Security → Create and manage API tokens

This server is generated into your kit twice, as `*/mcp/jira.py` (Python,
standard library only) and `*/mcp/jira.js` (Node.js) — no `uv`/`uvx`, pip
or npm package. Its starter (`jira.cmd` on Windows, `jira.sh` on
macOS/Linux) uses Python 3.8+ if installed, else Node.js 18+, else
downloads a private Node.js once into `~/.agent-kit/runtime/` (no admin
rights, PATH unchanged) — the first start then takes a little longer.
It talks to your Jira site's REST API directly.

**Which runtime is it using?** Open `.agent/jira/runtime.json` in the
project (`kind`: `python`, `node` or `node-private`), or ask the
assistant — `jira_whoami` reports it too.

**Other OS.** The MCP config is written for the OS you downloaded the kit
on. A teammate on the other OS changes Jira's entry to
`"command": "sh", "args": ["<dir>/mcp/jira.sh", ".env.local"]` (macOS/Linux)
or `"command": "cmd", "args": ["/d", "/c", "<dir>\\mcp\\jira.cmd", ".env.local"]`
(Windows).

**Cloud vs Data Center/Server.** A Cloud site uses your email + API token.
For Data Center/Server, put a Personal Access Token in `JIRA_PERSONAL_TOKEN`
(in `.env.local` or your environment) — it takes precedence and the
email is not used.

Tools: `jira_whoami`, `jira_list_projects`, `jira_search`, `jira_get_issue`,
`jira_create_issue`, `jira_batch_create_issues`, `jira_update_issue`,
`jira_add_comment`, `jira_get_transitions`, `jira_transition_issue`,
`jira_create_issue_link`, `jira_find_user`, `jira_get_create_meta`,
`jira_search_fields`.

---

## Playwright MCP — Browser Automation

> Optional settings only (browser, headless mode) — both have automatic defaults.

### Environment variables

macOS/Linux — add to your shell profile (`~/.zshrc` or `~/.bashrc`):

```bash
export PLAYWRIGHT_HEADLESS="false"
export PLAYWRIGHT_BROWSER="chromium"
```

Windows — set as *user* environment variables (PowerShell):

```powershell
[Environment]::SetEnvironmentVariable('PLAYWRIGHT_HEADLESS', 'false', 'User')
[Environment]::SetEnvironmentVariable('PLAYWRIGHT_BROWSER', 'chromium', 'User')
```

- **`PLAYWRIGHT_HEADLESS`** — Run without a visible window — true or false (optional; left empty it runs headless on a machine with no display or in CI, otherwise shows the window)
- **`PLAYWRIGHT_BROWSER`** — Browser to drive — chrome, msedge, firefox or webkit (optional; left empty it uses your installed Chrome, then Edge, else downloads Chromium once)

Starts Microsoft's `@playwright/mcp` through a small generated launcher
(`*/mcp/playwright.js`), so it behaves the same in Claude Code, Copilot and
Cursor and on Windows, macOS and Linux. Needs Node.js 18+ and internet
access on first start (`npx` downloads the pinned package once).

**Nothing to configure.** Both settings below are optional; left empty the
launcher chooses for your machine:
- Browser: your installed Google Chrome, else Microsoft Edge, else it
  downloads Chromium once (a one-time wait on the first start — if the
  first connection times out, restart your IDE and it will be ready).
- Window: shown normally; headless on a machine with no display (SSH, WSL,
  containers) or when `CI` is set.

Set `PLAYWRIGHT_BROWSER` (chrome, msedge, firefox, webkit) or
`PLAYWRIGHT_HEADLESS` (true/false) to override. Any `PLAYWRIGHT_MCP_*`
variable you set in your real environment takes priority over both.

The server has no base-URL setting: give the assistant full URLs, e.g.
"open http://localhost:3000/login". The app under test must already be
running. For a login-protected site, sign in once in the visible window.
Screenshots and traces are saved under `.playwright-mcp/` in the project.

---

## After Setup

1. Reload your shell: `source ~/.zshrc` (or `source ~/.bashrc`). On Windows,
   user env vars apply to newly started processes only.
2. **Fully restart** your IDE/tool (not just "Reload Window") — MCP servers
   only connect at process startup, and the process must start after the
   env vars exist.
3. On first load, Claude Code shows a trust prompt for the project `.mcp.json` — approve it so the servers can start.
4. The MCP servers will start automatically using `.mcp.json` in
   this kit.

## Troubleshooting

- **Server fails to start:** Check that all required env vars are set (`echo $VAR_NAME`) in a shell started after setup — `${VAR}` placeholders do not read `.env.local` files
- **401 / Unauthorized:** Token is wrong, expired, or lacks required scopes
- **403 / Forbidden:** Your account may not have permission for the resource
- **Connection refused:** For Postgres, verify the host is reachable and credentials are correct

## Security Best Practices

- Never commit tokens to version control (including `.env.local` files — keep them git-ignored, and rotate any token that was ever committed or pasted elsewhere)
- Rotate tokens every 90 days
- Use the minimum scopes needed
- For team/CI use, prefer service accounts over personal tokens
