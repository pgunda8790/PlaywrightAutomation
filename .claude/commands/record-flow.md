---
description: Set up a pause point for manual recording — a fresh scratch file, or a temporary checkpoint inside an already-partly-automated real spec to continue from — then turn the raw code you paste back into a spec that matches this repo's framework structure
---

# /record-flow

The full lifecycle for recording a flow using this project's **real**
authentication (`loginSF()`, JWT-based) instead of a Playwright-CRX
recording, which would need a slow, separate manual UI login with no reuse
value (see `QA Agent Updated/CHANGELOG-vs-fa-qa-agent.md`, "Reviewed,
decided against"). This mirrors a technique already used in this project:
`playwright test --debug` gets killed by this environment after ~20-45s, so
plain `page.pause()` is the manual-recording method that actually works
here. Three parts, run across separate turns of the same conversation —
set up, wait for the human to record, then clean up what they paste back:

1. **Set up** a pause point to record from — in a scratch file (self-created
   or made on request), or as a **temporary checkpoint inside an existing,
   already-partly-automated real spec** (see Case 3 below).
2. *(Human does this outside the conversation: runs it headed, records in
   the Inspector, copies the generated code.)*
3. **Clean up** the raw code the human pastes back, rewriting it to match
   this repo's framework conventions, and place it properly.

## Part 1 — Set up login + pause

Three cases, depending on what the human already has:

**Case 1 — a scratch file the human already created themselves.** They name
its path. Read it, add an import for `loginSF` (correct relative path to
`utils/auth` from that file's location) if it isn't already there, then
insert `await loginSF(page);` followed by `await page.pause();` at the point
they indicate (start of the test body if unspecified).

**Case 2 — no file yet, ask for one to be created.** In a folder they name,
or with no location given — scaffold it fresh. Default location when none is
given: `scripts/adhoc/_record_<module-slug>_<yyyyMMdd-HHmm>.spec.ts` (reusing
this repo's existing `scripts/adhoc/` convention for one-off,
underscore-prefixed exploratory specs — see the other `_check*.spec.ts`,
`_explore*.spec.ts` files already there). If they name a different folder,
create it there instead, same naming shape, same content:

```ts
import { test } from '@playwright/test';
import { loginSF } from '../../utils/auth';

// SCRATCH FILE — for manual recording only. Do not commit, do not add to
// the real suite. Delete once its code has been cleaned up and placed
// elsewhere (Part 3).
//
// Run with: npx playwright test <this file> --headed
// Do NOT use --debug — it gets killed by this environment after ~20-45s.

test('record a flow', async ({ page }) => {
  await loginSF(page);
  await page.goto(`${process.env.<ENV_VAR>}`); // module's entry URL, see below
  await page.pause();
});
```

For Cases 1 and 2, pick the starting URL from the env vars this repo already
uses per module (see `QA Agent Updated/CLAUDE.md`'s project profile): e.g.
`summitEventUrl` for Summit Events, `MY_BU_PORTAL` for the student portal
modules, `orgURL` for a raw Salesforce/Setup page. Ask which one if it isn't
obvious from the file's location or the human's request — don't guess which
app/page they want to land on.

**Case 3 — continuing a partially-automated real spec.** The human names an
existing **real** spec file (not a scratch file) that already has some steps
automated, and wants to keep recording from where it currently stops — e.g.
"open `REG-001-to-017_RegistrationFlow.spec.ts`'s new `[REG-032]` test in
pause mode so I can continue from the Billing step." This is different from
Cases 1-2 in three ways:
- **Do not add `loginSF(page)`** — the real file already handles its own
  login/setup; adding a second one would re-authenticate mid-test.
- Insert **only** `await page.pause(); // TEMP recording checkpoint — remove
  after merging the continuation (see /record-flow)` — right after the last
  already-automated line in the test the human points to (or at the exact
  point they indicate). The comment matters: anyone opening this file mid
  process should immediately see this pause is temporary, not a permanent
  part of the test.
- Tell the human to run that **real spec file itself** headed (never
  `--debug`) — it will execute every already-automated step for real against
  the real app, then stop at the checkpoint, so recording picks up from the
  actual live state the existing automation leaves behind, not from scratch.

Tell the human plainly, once this part is done: run it headed (never
`--debug`); `page.pause()` opens the Inspector with a **Record** toggle —
turn it on, perform the flow, then come back and paste the generated code
from the Inspector's code pane.

## Part 2 — (nothing to do; wait for the human to paste code back)

## Part 3 — Clean up the pasted code

When the human pastes raw Inspector-generated code back, it is a draft, not
a finished spec — raw recordings always need the same rework
`/automate-testcase` already does for written test cases (reuse that
command's Step 3 "discover before writing" rules exactly, including its read
of `QA Agent Updated/.claude/qa-conventions.md`):

1. **Strip the recorded login/navigation** — for Cases 1-2 only. The pasted
   code will include whatever the recorder captured getting to the starting
   page; discard that, since `loginSF(page)` (and a `goto`) already does that
   job. For Case 3 there's nothing to strip here — recording started from an
   already-mid-flow state, so the pasted code should already begin at the
   right point.
2. **Reuse existing Page Objects and helpers** (`pages/`, `utils/`) for
   anything the recording did that already has a method — replace the raw
   recorded locator/action with a call to that method. Only keep a raw
   locator for something genuinely not covered yet, and consider whether it
   belongs as a new Page Object method rather than inline in the test.
3. **Replace hardcoded recorded values with the data-driven pattern** — if
   the human typed real values while recording (a name, an amount, a date),
   pull the equivalent from the module's existing `data/*.xlsx` test data
   (adding a row if genuinely new) rather than leaving the literal recorded
   value in the spec.
4. **Wrap it properly**: a `test('[TC-ID] <title>', ...)` block, titled and
   tagged per this repo's convention, following `playwright-testing-rules`
   (role-based locators, web-first assertions, no fixed sleeps) — the
   recorder's raw output rarely matches this on its own (CSS selectors
   instead of role locators, no assertions at all, just actions).
5. **Confirm the document-generation hook is present** in whichever file the
   cleaned-up code ends up in — `import '<relative-path-to>/utils/Screenshothooks';`
   immediately after the `@playwright/test` import, before any other import
   (see `QA Agent Updated/.claude/qa-conventions.md`'s "Document generation
   hook" entry). For Cases 1-2 landing in a brand-new file, add it; for all
   cases landing in an existing real spec file, check it's already there
   before assuming so — don't skip this just because the file predates the
   convention.
6. **Place it:**
   - **Cases 1-2 (scratch file source):** never inside the scratch file
     itself. Ask where the cleaned-up code belongs (an existing feature-area
     spec file, or a `scripts/<module-slug>/` staging file, same as
     `/jira-testcases`/`/automate-testcase`) rather than assuming, then
     delete the scratch file once its code has been moved into the real
     location.
   - **Case 3 (real-file checkpoint source):** append the cleaned-up
     continuation directly after the checkpoint, in the same real file and
     the same `test()` block — it's an obvious continuation of what's already
     there, not a new location to choose. Then **delete the temporary
     `page.pause()` line** (and its comment) — a real spec must never keep a
     manual-recording pause in committed code.

Report what was reused vs. newly written, same as `/automate-testcase`'s
Step 5 checkpoint — and don't commit anything without the human confirming
it first.
