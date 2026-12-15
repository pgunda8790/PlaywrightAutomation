---
description: Generate consolidated test scenarios from a Jira story (grouped by shared flow/page, minimal scenario count)
---

You are drafting **manual test scenarios** (not automation code) from a Jira story, for review before any Playwright spec is written.

## Input
`$ARGUMENTS` is either:
- a Jira issue key (e.g. `UEP-SUMMIT-123`, `CASE-45`) — fetch it via the Atlassian MCP tools (`getJiraIssue`, following any linked sub-tasks/epics if the story references them) to get the summary, description, and acceptance criteria, or
- pasted story/AC text directly — use it as-is, do not fetch anything.

If neither a key nor story text is present, ask the user for one and stop.

## Step 1 — Extract
Pull out: story title, user story statement, every acceptance criterion (number them AC1, AC2, ...), and any explicitly named pages/screens/flows/roles.

## Step 2 — Group before writing scenarios
Identify the distinct **flows/pages** the story touches (e.g. "registration form", "payment step", "case status transition"). Map every AC to the flow it belongs to.

Default consolidation rule: **one scenario per shared flow**, asserting all of that flow's ACs as multiple verification steps inside it — not one scenario per AC.

Only give an AC its own separate scenario when it genuinely can't share a flow, i.e.:
- it requires a different precondition/starting state that would contaminate the other assertions,
- it requires a different user role/permission level,
- it's a negative/error path that is mutually exclusive with the happy path in the same scenario,
- it's a known-issue/edge case that must stay isolated (see project convention: known-broken items get `test.fail()` + Allure tag, not folded into a passing scenario).

Do not force-merge ACs just to hit a low count — if merging would make a scenario's pass/fail ambiguous, split it instead and say why.

## Step 3 — Output format
Assign each scenario a stable id: `TC-<STORY_KEY>-<NN>` (e.g. `TC-UEP-SUMMIT-123-01`),
numbered in output order. This id is never reused or renumbered on a later re-run for
the same story — a withdrawn scenario's id is retired, not reassigned.

For each scenario:

```
### TC-<STORY_KEY>-<NN>: <title>
Priority: High | Medium | Low
Category: positive | negative | edge | integration | ui
Covers: AC<x>, AC<y>, ...
Preconditions: ...
Steps:
 1. ...
 2. ...
Expected Results:
 - (AC<x>) ...
 - (AC<y>) ...
```

Then end with a **traceability table**: every AC number → which scenario covers it, so nothing silently drops during consolidation.

## Step 4 — Offer to save (optional, off by default)
Do not save a file unless asked — showing the scenarios in chat for review is the
normal outcome of this command. Only after Step 3's output, ask once: **"Save these
as a file for a later Jira push (via jira-push-bulk)?"** Yes / No.

If yes, write `output/<STORY_KEY>_test_cases.md`, one row per scenario, matching the
columns `jira-push-bulk` (QA Agent Updated) expects so it can create each one as a
sub-task under the story without any reformatting:

| Test Case Field | Value |
|---|---|
| `TC-<ID>` + Title | from Step 3 |
| Category | from Step 3 |
| Full TC table | preconditions, steps, expected results from Step 3 |
| Priority | from Step 3 |
| Story ID | `<STORY_KEY>` |

If no, or if the user hasn't said yes, do nothing further — this step must never
write a file silently.

## Constraints
- Keep the scenario count as low as the "only split when necessary" rule above allows — state the final count and don't pad it back up.
- Plain-English test scenarios only. No Playwright/TypeScript code, no page-object references, unless the user explicitly asks you to automate afterward.
- If something in the story is ambiguous enough to change grouping (e.g. unclear whether two ACs share a precondition), ask rather than guessing.
