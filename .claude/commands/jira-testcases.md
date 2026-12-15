---
description: Generate manual test cases from a Jira story and save them into a new per-story Excel file under scripts/<module>/ (never the real tracker directly)
---

# /jira-testcases

Turns a Jira story into test case rows saved to a file — not a chat-only
draft. This is the "give me a Jira ID, generate the test cases" step;
`/automate-testcase` is the separate, later step that writes a Playwright
spec next to this same file.

**Generated rows never go straight into the real, team-maintained tracker.**
Each story gets its own new Excel file, named after its Jira id, sitting
flat inside that module's `scripts/` folder — no extra per-story
subfolder. Merging a reviewed story's file into the real tracker (and its
spec into the real regression suite) is a manual step a human does later,
explicitly — this command only *reads* the real tracker, to keep id
numbering consistent, and never writes to it.

## Input
`$ARGUMENTS` is either a Jira issue key (e.g. `UEP-SUMMIT-123`, `CASE-45`) or
pasted story/AC text. Same rules as `/jira-scenarios`: fetch via the
Atlassian MCP tools for a key, following linked sub-tasks/epics; use pasted
text as-is. **A Jira id is required** — unlike `/jira-scenarios`, this
command cannot run on pasted text alone if no issue key is known, since the
output folder and file are named after it. If pasted text has no id, ask for
one before continuing; do not invent a placeholder id.

## Step 1 — Which module, which folder
This repo keeps one test-case tracker **per module** (used only as a
read-only reference for id numbering — see Step 3):

| Module | Real test-case file (read-only) | Sheet | Staging folder slug |
|---|---|---|---|
| Summit Events | `data/SummitEventTestCases.xlsx` | `SummitRegressionTestcases` | `summit` |
| Case Management | `data/CaseManagementTestCases.xlsx` | `CaseManagementRegressionTestcases` | `casemanagement` |
| License Assignment | `data/LicenseAssignmentTestCases.xlsx` | `LicenseAssignmentRegressionTestcases` | `licenseassignment` |
| Orientation | `data/OrientationTestCases.xlsx` | `OrientationRegressionTestcases` | `orientation` |
| Ugrad | `data/UgradTestCases.xlsx` | `UgradRegressionTestcases` | `ugrad` |

Work out the module from the Jira key's project/component/epic, or from
which part of `tests/` the story clearly belongs to. **If it's genuinely
ambiguous**, do not guess — picking the wrong module means writing into the
wrong staging folder. Ask with the option picker: **"Which workstream does
this belong to?"**, options **Summit Events / Case Management / License
Assignment / Orientation / Ugrad** (plus "Other"). Never fall back to a
default module.

**Target file** (create the module folder and file if they don't exist —
this is the normal case, since every story gets a new file):

```
scripts/<module-slug>/<JIRA-ID>.xlsx
```

e.g. a Summit story `UEP-1017` → `scripts/summit/UEP-1017.xlsx`. This
mirrors `scripts/adhoc/`, already used in this repo for one-off specs that
live outside the official `tests/` tree. `/automate-testcase` later writes
that same story's Playwright spec as `scripts/<module-slug>/<JIRA-ID>.spec.ts`
— same folder, same base name, sitting right next to the Excel file.

**If a file for this exact Jira id already exists** (a second run on the
same story), read its header and add to it rather than overwriting or
creating a duplicate.

**Otherwise, create the file** using the exact same header as the real
tracker — same columns, same order, so a later manual merge is a straight
copy, never a reformat:

```
Feature | Test Case Number | Jira Ticket | QA Purpose | Logged-in | Test Description |
Test Preconditions | Test Data | Test Steps | Expected Outcomes | Additional Comments |
Actual Results QA | Pass/Fail QA | QA Tester | Date Tested | Environment |
Actual Results UAT | Pass/Fail UAT | UAT Tester | Date Tested | Environment |
Automation Candidate | Automation Development Complete
```

Use `exceljs` (already a project dependency) to read/write — never hand-edit
the binary format, and never drop a column when appending rows (the exact
column-dropping bug this project has hit before with xlsx edits). Never open
the real tracker file in write mode — read it, close it, write only to the
per-story file under `scripts/`.

## Step 2 — Extract and consolidate
Before writing anything, read `QA Agent Updated/.claude/qa-conventions.md` —
repo-wide facts (known automation blockers, the `QA Purpose` vocabulary, and
anything a human has said to remember for every future build) that Step 4
below draws on, so the same judgment call isn't re-reasoned from scratch
every run.

Same method as `/jira-scenarios`: pull the story title, user story statement,
and every acceptance criterion (AC1, AC2, ...). Group ACs into one test case
per shared flow/page rather than one per AC — only split out an AC into its
own row when it needs a different precondition/role, is a negative/error
path, or is a known-issue edge case. State the final row count and why, same
as `/jira-scenarios`'s consolidation rule.

## Step 3 — Assign the Test Case Number
The real tracker is the source of truth for numbering, even though this
command never writes to it. Numbers now live in many small per-story files
instead of one shared staging file, so check **all** of them: read the
`Test Case Number` column from the real tracker, **and** from every existing
`scripts/<module-slug>/*.xlsx` file for this module (glob them — a prior
story's file may already hold a higher number the real tracker doesn't have
yet). Take the highest number found across all of them and continue from
there. Find this feature area's prefix (e.g. `UEP-SUMMIT-`, `REG-`, `UGRD-`
— see the per-folder id rule in `QA Agent Updated/CLAUDE.md`). Never invent a
new prefix and never reuse or renumber an id already seen anywhere, even for
a withdrawn/superseded case — skip the number instead.

## Step 4 — Append the rows (to the per-story file only)
For each consolidated test case, append one row with:
- `Feature` — the page/flow name.
- `Test Case Number` — from Step 3.
- `Jira Ticket` — the story key.
- `QA Purpose` — per `qa-conventions.md`'s vocabulary (default: the
  short-tag style, `Functional` / `Regression` / `Security`, combinable).
- `Test Description`, `Test Preconditions`, `Test Data`, `Test Steps`,
  `Expected Outcomes` — from the extracted ACs.
- `Automation Candidate` — Yes, unless a known blocker from
  `qa-conventions.md` applies (use its exact value, e.g.
  `Blocked - needs inbox/SFMC access`) or a new, genuinely one-off reason
  applies (state it in `Additional Comments` either way — never leave a
  No/Blocked value unexplained).
- Leave every QA-execution column blank (`Actual Results QA`, `Pass/Fail QA`,
  tester, date, environment, UAT equivalents) — those are filled by a human
  running the case, not by this command.

Save the per-story file. This step **always saves** — unlike
`/jira-scenarios`, there is no "save this?" question here; that's the point
of this command. The real tracker is never opened for writing.

## Step 5 — Report
State clearly: the **`scripts/<module-slug>/<JIRA-ID>.xlsx`** file written
to (created vs. already existed) — make it obvious this is a new per-story
file, not the real tracker — how many rows were added and their Test Case
Numbers, and the final count/reasoning from Step 2's consolidation. Mention
`/automate-testcase <ID>` as the next step for any row marked an automation
candidate (it will write the spec next to this same file), and that merging
this story's file into the real tracker — and its eventual spec into the
real regression suite — is a separate, manual step the human does later, not
something this command does.
