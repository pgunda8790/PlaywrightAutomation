---
description: Turn a test case from its scripts/<module>/<JIRA-ID>.xlsx file into a Playwright spec sitting next to it, strictly following this repo's existing framework conventions
---

# /automate-testcase

Takes a test case out of the per-story Excel file `/jira-testcases` wrote
(or one set up by hand the same way) and turns it into an automated
Playwright spec, written right next to that Excel file — reusing the right
page objects and helpers, following the project's existing data-driven
pattern. This is a separate, explicit step from generating the test case —
never run it automatically right after `/jira-testcases`; wait to be asked.

## Input
`$ARGUMENTS` is a Jira id (e.g. `UEP-1017`) and, if that story's file has more
than one test case, which `Test Case Number` to automate (default: all of
them, one at a time, confirming each — never silently automate a whole
story's cases without saying so first).

## Step 1 — Find the module and the row
Use the same module table as `/jira-testcases` (Summit / Case Management /
License Assignment / Orientation / Ugrad). If the module is ambiguous from
the id alone, do not guess — ask with the option picker: **"Which workstream
does this belong to?"**, options **Summit Events / Case Management / License
Assignment / Orientation / Ugrad** (plus "Other"). Never fall back to a
default module.

Read the row(s) from `scripts/<module-slug>/<JIRA-ID>.xlsx`
(`Feature`, `Test Description`, `Test Preconditions`, `Test Data`,
`Test Steps`, `Expected Outcomes`). If that file doesn't exist, say so and
stop — don't invent a test case to automate; suggest running
`/jira-testcases <JIRA-ID>` first.

Each module's existing regression folder (where the real, merged suite
lives — referenced in Step 3, never written to here):

| Module | Regression folder |
|---|---|
| Summit Events | `tests/summitEvents/New Regression/` |
| Case Management | `tests/Case Management/Regression/` |
| License Assignment | not set up yet |
| Orientation | not set up yet |
| Ugrad | not set up yet (flat `tests/ugrad/`) |

## Step 2 — Check it isn't already automated, in either place
Two separate checks, because "already automated" can mean two different
things:
1. **Already in the real suite?** Look up this Jira ticket in the real
   test-case tracker (`data/<Module>TestCases.xlsx`) to see if it already has
   an official `Test Case Number` there, then check the real traceability
   matrix (`data/<Module>TraceabilityMatrix.xlsx`) for that number's
   `Coverage Level`. If it's "Full" with a `Spec File` listed: **stop and
   report it** — this story (or one very like it) is already covered by the
   real suite; don't re-automate it. (This is exactly the kind of overlap a
   differently-numbered new story can otherwise hide — always run this
   check, not only when the ids obviously match.)
2. **Already staged for this story?** If `<JIRA-ID>.xlsx` already has a
   `Traceability` sheet (added by a prior `/automate-testcase` run — see
   Step 6) with a row for this `Test Case Number` and a `Spec File` already
   listed: **stop and report it** — don't create a duplicate spec.

If neither check finds existing coverage, continue.

## Step 3 — Discover before writing anything (brownfield rule)
Never scaffold something that already exists. Before writing a line of spec
code, also read `QA Agent Updated/.claude/qa-conventions.md` — if this test
case's blocker was already seen before (e.g. it needs real email-delivery
verification, or it's SFMC-config-only with no UI), stop here and report
that instead of trying to automate it; don't rediscover a known blocker from
scratch. Otherwise:
1. **Page objects.** Search `pages/` for a Page Object already covering this
   flow/page (e.g. `pages/ugrad/contactRecordPage.ts`,
   `pages/summit/...`). Reuse its existing methods. Only add a new method,
   or a new Page Object file, if the flow genuinely isn't covered yet — and
   when adding one, follow the same class/method shape as its neighbors.
2. **Shared helpers.** Search `utils/` (e.g. `utils/summitHelpers/`,
   `utils/UgradHelpers/`, `utils/apiHelper.ts`, `utils/auth.ts`) for existing
   login, setup, or data-prep helpers this test case needs. Reuse them —
   never re-implement login or a setup flow that already has a helper.
3. **Test data.** This project is data-driven: specs read rows from the
   module's test-data file under `data/` (e.g. `data/summitEvents_test_data.xlsx`,
   `data/ugrad_test_data.xlsx`) rather than hardcoding values. Add the new
   test case's data as a row there, in the same shape as existing rows, and
   read it the same way the existing specs in that folder already do
   (check one sibling spec file to see its actual read/loop pattern before
   writing a different one).
4. **Target file — same folder as the test-case Excel, not the regression
   suite.** Newly generated automation never goes straight into the real
   regression folder. It's written flat into the module's `scripts/` folder,
   same base name as the Excel file: `scripts/<module-slug>/<JIRA-ID>.spec.ts`
   — e.g. `scripts/summit/UEP-1017.spec.ts` sitting right next to
   `scripts/summit/UEP-1017.xlsx`. One file per **story**, not per feature
   area. If this story already has a spec file (a second test case from the
   same story being automated), add to that same file rather than creating
   another one.

   Merging a story's spec from `scripts/<module-slug>/` into the
   shared, merged regression suite (the existing one-file-per-feature-area
   files like `REG-001-to-017_RegistrationFlow.spec.ts`) is a **separate,
   manual step** the human asks for explicitly later, once the story's tests
   are reviewed and confirmed good — this command does not do that merge
   itself.

## Step 4 — Write the spec
Title the test with its Test Case Number in brackets at the start, exactly
like the existing convention: `test('[REG-009] Required fields that are
initially missing remain editable...', async ({ page }) => { ... })`. If two
test cases from the *same story* are really just different assertions taken
during the same walkthrough (same precondition, same login, same page)
rather than distinct journeys, add them into one `test()` block in that
story's file and prepend each id to the title's bracket list
(`[REG-001][REG-003]...`) instead of writing near-duplicate tests — the same
judgment the merged regression files already use for this, just scoped to
one story's file for now instead of one feature area's file.

Every new spec file gets the document-generation hook: `import
'<relative-path-to>/utils/Screenshothooks';` immediately after the
`@playwright/test` import, before any other import — see
`QA Agent Updated/.claude/qa-conventions.md`'s "Document generation hook"
entry. Non-negotiable for every module, including a brand-new spec file that
has no sibling to copy the pattern from.

Follow `playwright-testing-rules` (role-based locators, web-first
auto-waiting assertions, no fixed sleeps, one user-visible behavior per
test). The test's steps and assertions come from the tracker row's
`Test Steps` and `Expected Outcomes` — don't invent behavior the test case
didn't describe,
and flag back to the human if a step can't be automated as written (e.g. it
needs a real screen reader) rather than silently skipping it.

## Step 5 — Human checkpoint before anything is committed
Once the spec is written: report what changed (files touched, which page
object/helper/data file were reused vs. newly created), give the exact
command to run just this spec, and ask the human to run it and confirm
before anything is committed — same rule the `orchestrator` agent already
follows elsewhere in this kit. Never commit this on your own.

## Step 6 — Record what happened, only after the human confirms
Nothing here touches the real tracker or real traceability matrix — those
are only ever read (Step 2), never written, until a human does the actual
merge later. Everything this step writes stays inside staging:

1. In `<JIRA-ID>.xlsx` itself (same file `/jira-testcases` created), add or
   update a **`Traceability`** sheet — create it, with this header, if it
   doesn't exist yet: `Test Case Number | Coverage Level | Spec File |
   Test Name | Step Name(s) | Traceability Notes`. Set `Coverage Level` →
   **"Story-wise (not yet merged)"** (never "Full" — that value only gets
   set once a human has actually merged this into the real suite), `Spec
   File` pointing at the new spec's path, `Test Name`, `Step Name(s)`, and a
   `Traceability Notes` line stating what was reused vs. newly created. Also
   set `Automation Development Complete` on the matching row in that same
   file's main sheet (e.g. "Completed" with a one-line note) — every other
   column there, especially the QA-execution columns, stays untouched.
2. Append one row to **`scripts/<module-slug>/GenerationLog.xlsx`** (create
   it, with this header, if it doesn't exist yet — this file is new, shared
   across every story in the module, and purely a convenience; it is not a
   file anyone on the team already tracks): `Date | Jira Id | Test Case
   Number | Spec File | Test Name | Action | Notes`. `Action` is `New test()
   added` or `Extended existing test()` (per Step 4's judgment call on
   sharing a block). This is the one chronological place to see everything
   generated recently across every story in the module, without already
   knowing which story's folder to open. Never overwrite or reorder earlier
   rows here — it's an append-only log.

Report the final state: spec file path, the story file's new `Traceability`
row, and the `GenerationLog` row — so the change is visible without having
to read the new spec code to know what happened.
