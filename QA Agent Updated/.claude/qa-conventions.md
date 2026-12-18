# QA generation conventions (remembered across every script/test-case build)

This file holds **repo-wide** facts — things that are the same answer for
every module and every story. It is deliberately narrow: per-module details
like test-case ID schemes are *not* here, because those vary by folder and
are discovered fresh each time (see the per-folder id rule in
`QA Agent Updated/CLAUDE.md`'s project profile). This file is for the other
kind of thing — a judgment call or a convention that should give the same
answer no matter which story or module prompted it.

`/jira-testcases`, `/automate-testcase`, and `/record-flow` all read this
file before generating anything.

## How entries get added here

When the user says something like **"remember this for all future script
builds"**, "always do X from now on," or clearly means the same thing in
different words — add a new entry below, in the same shape as the existing
ones (the fact itself, then **why**, then a real example backing it up).
Confirm in one line what was added; never add something here silently
without saying so. Do not add something *per-module* here — if it only
applies to one module/folder, it belongs in that module's own convention
instead (e.g. the per-folder id rule), not in this repo-wide file.

## QA Purpose vocabulary

**Resolved: it's a short tag**, not a descriptive sentence — confirmed by
the human. Use `Functional` / `Regression` / `Security` (combinable with a
comma, e.g. `Functional,Security`) for every `QA Purpose` value
`/jira-testcases` generates.

This repo's own real files previously disagreed on this: `data/
SummitEventTestCases.xlsx` (`SummitRegressionTestcases` sheet) already used
the short-tag style; `docs/UEP_Summit Events_Releasewise QA Tracker.xlsx`
instead put a full descriptive sentence in the same-named column (e.g.
"Verify Cost Center Code is required when an event has a fee, on create and
on update..."). The Releasewise tracker's usage is the inconsistent one —
don't follow it as a model for new `QA Purpose` values, even though it's a
real file.

## Document generation hook (Word report)

**Every new spec file must import `Screenshothooks` immediately after its
`@playwright/test` import, before any other import** —
`import '../../../utils/Screenshothooks';` (adjust the relative depth to
wherever `utils/Screenshothooks` sits from that file's actual folder) — e.g.:

```ts
import { test } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
```

This applies to every `test()` written by `/automate-testcase` or
`/record-flow`, in every module, with no "it's just a quick spec" exception —
add it as the very last line of writing/placing the spec, right alongside
wrapping the test in its `test('[TC-ID] ...', ...)` block.

**Why:** this one import is what wires a spec into the project's automatic
Word-report generation (`utils/Screenshothooks.ts` +
`utils/wordReportBuilder.ts` + `utils/WordreportReporter.ts`) — it captures a
screenshot after every `test.step()`, every locator action, and every
`expect()` assertion, and attaches a per-test `.docx` summary via Allure. A
spec missing this import still runs and passes/fails completely normally —
nothing about test *behavior* changes — so the gap is easy to miss and only
shows up later as a missing documentation artifact.

**Real example:** `tests/ugrad/Regression/UGRAD-001_ENSAProspect.spec.ts`,
`UGRAD-002_Counselor.spec.ts`, and `UGRAD-003_ParentGuardian.spec.ts` were all
missing this import (caught and fixed 2026-12-16) even though every other
module's specs (Summit Events, Case Management, License Assignment,
Orientation) already carry it. Always check for this on any new spec file
being written, not only ones in modules previously known to use it.

## Known automation blockers

Reuse these automatically when the exact same gap applies — don't
re-reason the same judgment call from scratch every time — but always
still state it explicitly in `Additional Comments` rather than silently
applying it.

- **No email-delivery (SFMC) verification infrastructure exists in this
  suite.** Anything that requires confirming an actual email's content or
  delivery (receipt text, a QR code shown only in an email, confirmation
  email wording) is a blocker here, not something `/automate-testcase` can
  cover. Mark `Automation Candidate` → `Blocked - needs inbox/SFMC access`.
  Real example: `UEP-147`/`UEP-148`'s confirmation-email receipt test cases
  in the Releasewise QA Tracker, both carrying this exact value.
- **An SFMC/config-only story has no Experience Cloud UI to test.** A story
  that's purely SFMC admin configuration, not something exposed in the
  Experience Cloud site, isn't a UI automation candidate. Mark
  `Automation Candidate` → `No - config/technical story only`. Real
  example: `EMAIL-001`, scaffolded as `test.skip()`'d — "SFMC admin
  tooling, not Experience Cloud UI."
- **Real assistive-technology verification can't be automated.** Screen
  reader narration (NVDA/VoiceOver/JAWS), a full keyboard-only navigation
  walkthrough, a drag-and-drop alternative, and 200%+ browser
  zoom/magnification checks are manual-only — tracked in
  `docs/Summit/Summit Manual QA Bucket.xlsx`, never as Playwright specs
  (axe-core only automatically covers contrast, missing alt text, ARIA
  misuse, and landmark/heading structure — nothing beyond that).
