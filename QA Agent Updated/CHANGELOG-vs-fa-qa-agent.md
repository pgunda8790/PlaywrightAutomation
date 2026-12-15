# Changes made to QA Agent Updated (vs. fa-qa-agent v0.3.1)

Context: the team currently uses `fa-qa-agent` (v0.3.1), a narrow Jira→test-case→
Playwright-script pipeline. `QA Agent Updated` (`bu-test-automation` v0.1.0) is a
broader multi-agent dev kit meant to replace it. Before switching, we compared
the two plugin's actual instructions line by line and found a few places where
QA Agent Updated was missing something fa-qa-agent used to guarantee. This file
tracks exactly what was changed in QA Agent Updated to close those gaps, so the
decision of "is this safe to standardize on" can be explained to the team.

**Nothing has been deleted.** `fa-qa-agent-0.3.1.zip` / `fa-qa-agent-0.3.1 (1).plugin`
are untouched. Both plugins currently sit side by side in the repo for review.

---

## Change 1 — Added a write-safety gate to `jira-ticket-manager`

**File:** `QA Agent Updated/.claude/skills/jira-ticket-manager/SKILL.md`

**In simple terms:** QA Agent Updated has two helpers that can write to
Jira — one for pushing a whole batch of stories at once
(`jira-push-bulk`), and one for a single everyday action like "create this
one bug" (`jira-ticket-manager`). The batch helper already did the safe
thing: show you what it's about to create, wait for your yes, then write
it. The single-ticket helper didn't — its instructions just said "confirm
before creating," with no requirement to actually show you the content
first or check afterward that it matches. Since the system can pick
either helper for the same kind of task, something as small as "log this
one bug" could skip the safety check entirely. The fix makes the
single-ticket helper follow the exact same five steps every time: show
you the content, wait for a yes tied to that specific thing, get a
separate yes for anything like a status change or delete, double-check
the result afterward, and stop and ask if anything goes wrong partway
through — instead of blindly retrying.

**Why (fuller detail):** `fa-qa-agent`'s `jira-publisher` had one hard rule for every Jira
write: show a dry-run preview, get explicit confirmation, then verify the
write afterward. In QA Agent Updated, that same rigor already existed in
`jira-push-bulk` (bulk pushes), but the single-ticket skill,
`jira-ticket-manager`, only said "confirm before creating" — no preview
artifact, no post-write check. Since both skills can be routed to for any
Jira task, a single bug/story create could go through the weaker path.

**What changed:** added a new section, "Write safety gate (applies to every
create, update, transition, or delete)," requiring, for every write — single
ticket included:
1. Show the exact content (or before/after diff) before writing — never write
   then report.
2. Wait for explicit confirmation tied to that specific preview (an earlier
   general go-ahead doesn't carry over).
3. Transitions and deletes require their own named confirmation — never
   bundled into a create/update confirmation.
4. Re-fetch the ticket after writing and confirm it matches the preview;
   report any mismatch instead of leaving it.
5. Stop on partial failure and ask how to proceed, rather than retrying blindly.

Also updated the "Creating a single story," "Creating a bug," "Bulk creation,"
and "Conventions" sections to point at this gate instead of the old one-line
"confirm before creating."

**Net effect:** single-ticket Jira writes through `jira-ticket-manager` now
get the same guarantees `fa-qa-agent` always enforced.

---

## Change 2 — Jira writes now require an upfront stop-and-ask, split from reads

**File:** `QA Agent Updated/CLAUDE.md`

**Why:** `fa-qa-agent` never touched Jira unless the user asked for it by
name — it wasn't even on the main menu. QA Agent Updated's default is the
opposite: its "mandatory routing" table says that if a skill matches a task,
it runs automatically, no task too small. For most tasks that's fine (and
arguably safer, since it guarantees the gated skill from Change 1 actually
gets used) — but for Jira specifically, you asked that any Jira *change*
still pause and ask first, not just route in automatically.

**What changed:**
- Split the single "Any Jira read or write" row in the mandatory-routing
  table into two rows: **reads** (search/view/query — still automatic) and
  **writes** (create/update/transition/comment/delete — now requires
  stopping to ask the human before the skill is even invoked).
- Added an explicit "Exception — Jira writes are never auto-routed" note
  right after the table: even when `jira-ticket-manager`/`jira-push-bulk`
  clearly matches, the agent must tell the human what it's about to do in
  Jira and wait for a go-ahead *before* starting that skill — separate from,
  and in addition to, the in-skill preview-and-confirm gate from Change 1.

**Net effect:** a Jira write now gets two checkpoints — one to start the
action at all, one on the literal content about to be sent — closer to how
cautious `fa-qa-agent` was about Jira, while every other task keeps QA Agent
Updated's automatic routing.

---

## Change 3 — Added a technical (not just instructional) block on unconfirmed Jira writes

**Files:**
- `QA Agent Updated/.claude/hooks/block-jira-unconfirmed-write.sh` (new file)
- `QA Agent Updated/.claude/settings.json`
- `QA Agent Updated/.claude/skills/jira-ticket-manager/SKILL.md`
- `QA Agent Updated/.claude/skills/jira-push-bulk/SKILL.md`
- `QA Agent Updated/CLAUDE.md`

**Why:** Changes 1 and 2 are both *instructions* — they tell the agent to ask
before touching Jira, but nothing physically stops a call that skips the ask.
Checked the actual Jira connector code (`mcp/jira.py` / `jira.js`): it has no
delete tool at all (correcting an earlier draft of this file, which wrongly
said deletes were exposed), but `create_issue`, `batch_create_issues`,
`update_issue`, `transition_issue`, `add_comment`, `create_issue_link`, and
`add_worklog` all execute with zero built-in confirmation check. Separately,
this repo already has a proven pattern for a *technical* guard — hooks like
`block-force-push.sh` and `block-destructive-fs.sh` physically block risky
terminal commands before they run — but that pattern had never been extended
to Jira. You asked for the same kind of hard backstop for Jira specifically.

**What changed:**
- New guard script `block-jira-unconfirmed-write.sh`: inspects every Jira
  write tool call and blocks it (exit code 2, call never reaches Jira) unless
  the call itself carries `confirmed_by_user: true`. Built with plain
  grep/sed (no Python dependency) after confirming Python isn't reliably
  present on this machine; tested directly against sample tool-call payloads
  for block / allow / read-passthrough cases.
- Wired into `.claude/settings.json`'s `PreToolUse` hooks, matched only on
  the Jira write tool names (reads are untouched), alongside the existing
  guards.
- Both Jira skills now instruct the agent to set `confirmed_by_user: true`
  only once the human has actually said yes to that specific preview — never
  speculatively.
- `CLAUDE.md`'s Jira-write exception note now documents that this is a real
  technical backstop, not only an instruction.

**Net effect:** a Jira write now has three layers before anything happens —
(1) CLAUDE.md's upfront "ask before starting," (2) the skill's own preview-
and-confirm, (3) this hook refusing the call outright if the confirmation
flag isn't set. Even if the first two are somehow skipped, the write itself
cannot go through.

---

---

## Round 2 — Closing the fuller feature-parity gaps

The first round (Changes 1-3) fixed a safety regression in Jira writes. This
round looks at whether QA Agent Updated can actually *do* everything
fa-qa-agent's pipeline did (menu, story-writer, test-case-writer,
test-script-writer, automation-runner), not just do Jira safely.

### Change 4 — Test/case IDs are now discovered per feature area, not guessed

**File:** `QA Agent Updated/CLAUDE.md`

**Why:** fa-qa-agent's `start` remembered a project's chosen ID scheme in a
profile file. QA Agent Updated has no equivalent memory. That matters here
specifically because this repo doesn't use one ID scheme — `UGRD-` under
`tests/ugrad/`, and inside Summit alone: `REG-`, `SESS-`, `PAY-`, `CANC-`,
`DON-`, `CUSTQ-`, `DETAIL-`, `FILTER-`, `HOME-`, `MLVL-`, `ORIENT-`,
`POSTREG-`, `QUES-`, `A11Y-`. A single hardcoded rule can't cover that.

**What changed:** rather than building a profile-memory system, added a rule
to `CLAUDE.md` listing every current prefix and its folder, and instructing
the agent to look at existing files in the same feature-area folder and
continue that prefix/numbering — never invent one or assume a repo-wide
default. Discovery instead of memory; works for every current and future
feature area without needing a stored-answers system at all.

**Net effect:** closes the one concrete pain point behind the "start" gap
without building fa-qa-agent's full profile/menu system, which would have
solved a problem (remembering preferences) this repo doesn't actually have
once IDs are discovered instead of asked.

### story-writer — reviewed, not needed

Checked: does the team actually draft Jira epics/stories from raw notes the
way fa-qa-agent's `story-writer` did? **No** — confirmed the team's real
workflow always starts from an existing Jira story written by a BA/PM; QA
work begins at "generate test cases/scripts for this story," never earlier.
fa-qa-agent's closest new-kit analog (`requirements-analyst`/
`enhance-requirement`) is also the wrong shape regardless — it's built for
a backend service's API/calculation spec, not a Jira epic/story (`CLAUDE.md`
already tells this repo's agents not to use that skill's API-contract phases,
since this project has no such service). No action needed.

### Change 5 — Bridged `jira-scenarios` to `jira-push-bulk`'s expected format

**File:** `.claude/commands/jira-scenarios.md` *(repo-level command, not
inside either plugin — predates both, built for this team's real workflow)*

**Why:** this repo already has its own command, `jira-scenarios`, that covers
most of what fa-qa-agent's `test-case-writer` did for this team's actual
starting point (an existing Jira story): pull every acceptance criterion,
group into consolidated scenarios, end with an AC-to-scenario traceability
table. The team doesn't currently push these into Jira as sub-tasks, but
fa-qa-agent's team is used to that capability and may ask for it later.
Without a shared ID/format, `jira-scenarios`' chat-only scenarios couldn't
simply be handed to `jira-push-bulk` (which expects a saved
`output/<STORY_ID>_test_cases.md` with `TC-<ID>`, a category, and a priority
per row) — someone would have had to reformat everything by hand later.

**What changed:** two small, backward-compatible additions —
1. Each scenario now gets a stable `TC-<STORY_KEY>-<NN>` id and a `Category`
   (positive/negative/edge/integration/ui) tag, visible in the normal chat
   output.
2. A new, **opt-in, off-by-default** last step: asks once whether to save
   the scenarios as `output/<STORY_KEY>_test_cases.md` in exactly the shape
   `jira-push-bulk` expects. Says no by default — today's behavior (chat-only
   review) is unchanged unless someone explicitly says yes.

**Net effect:** nothing changes for how the team uses `jira-scenarios` today.
If/when the team wants to push test cases into Jira as sub-tasks, the format
bridge already exists — no parallel rebuild of `test-case-writer` needed.

### Change 6 — Two new commands: per-story test-case generation and automation, never touching the real tracker

**Files (new, repo-level, next to `jira-scenarios.md`):**
- `.claude/commands/jira-testcases.md`
- `.claude/commands/automate-testcase.md`

**Why:** your actual day-to-day flow is "here's a Jira ID, generate the test
cases" followed, separately, by "now automate this one" — and you already
have a real spreadsheet format for this (`data/SummitEventTestCases.xlsx`),
richer than anything fa-qa-agent or `jira-scenarios` currently produce.
`jira-scenarios` is chat-first and markdown-shaped; this needed Excel, saved
by default, in your exact existing columns. The design went through a few
live iterations (tested against a real story, `UEP-1019`) before landing
here — earlier drafts wrote straight into the real tracker, then into a
shared per-module staging file, before settling on one file per story,
because: (a) nobody should risk the real, team-maintained tracker file while
this tooling is new, (b) some stories being automated are old enough that
nobody can say what release they belong to, so release tracking needed to
not be a blocker at all, and (c) a flat, obviously-separate file per story is
the easiest thing to point a teammate at and say "check this one."

**What changed:**
- `/jira-testcases <JIRA-ID>` — fetches the story, consolidates ACs into test
  cases (same grouping logic as `jira-scenarios`), and **always** saves them
  to a **new file named after the Jira id**, flat inside that module's
  folder: `scripts/<module-slug>/<JIRA-ID>.xlsx` (e.g.
  `scripts/summit/UEP-1019.xlsx`) — same columns as the real tracker, so a
  later manual merge is a straight copy. **Never writes to the real tracker**
  (`data/SummitEventTestCases.xlsx` etc.) — only reads it, to keep id
  numbering consistent across the real file and every story's staged file.
  Mirrors `scripts/adhoc/`, already used in this repo for specs that live
  outside the official `tests/` tree. Generalizes to every module
  (Case Management, License Assignment, Orientation, Ugrad) the first time
  each is used.
- `/automate-testcase <JIRA-ID>` — looks up the test case row in that same
  file, checks **two** things before writing anything: whether the real
  traceability matrix already shows this story's Jira ticket as fully
  covered by the real suite (catches overlap even when the ids don't match —
  this is exactly how testing it live caught that `UEP-1019` already
  substantially overlaps `REG-013`/`REG-014`), and whether this story's own
  file already has a spec recorded. Then **discovers before writing**: reuses
  existing Page Objects under `pages/`, existing helpers under `utils/`, and
  the existing data-driven `data/*.xlsx` pattern. Writes the spec flat next
  to the Excel file, same base name: `scripts/<module-slug>/<JIRA-ID>.spec.ts`.
  Stops for a human checkpoint before anything is committed (same rule the
  `orchestrator` agent already follows). Only after confirmation does it
  record the result **inside that same story's Excel file** (a new
  `Traceability` sheet, `Coverage Level` → "Story-wise (not yet merged)" —
  never "Full", that's reserved for after a human actually merges it) and
  append one row to a per-module `scripts/<module-slug>/GenerationLog.xlsx`
  — a chronological view across every story in the module, also new, also
  never the real tracker.
- **Merging a story's file/spec into the real tracker and real regression
  suite stays a manual step** a human asks for explicitly, later — neither
  command does this automatically, by design, to keep the first version of
  this simple.

**Net effect:** closes most of the remaining `test-script-writer` gap and
the "save by default, in the team's real format" half of `test-case-writer`
— built around the team's real file format, without the real, shared
tracker files ever being at risk from new, untested tooling.

---

## Reviewed, no change made (decisions, not gaps)

These were checked against fa-qa-agent and intentionally left as-is:

- **Question-asking style / autonomy.** fa-qa-agent asked one narrow question
  at a time before acting on anything; QA Agent Updated plans and proceeds
  autonomously, confirming near the end. Decided this is an intentional
  scope/style difference for a broader dev kit, not a regression — no change.
- **Test script file/folder conventions.** fa-qa-agent would have scaffolded
  its own standalone spec library (`output/`, `support/`, `library-index.md`)
  for a new app. Checked `QA Agent Updated/CLAUDE.md` (project profile
  section) — it already correctly documents this repo's real conventions
  (Page Object Model under `pages/`, shared flows under `utils/`, `TEST_ENV`
  env selection) and instructs new coverage to extend the existing suite, not
  scaffold a parallel one. No change needed.
- **Plugin naming/identity** (`fa-qa-agent` v0.3.1 vs `bu-test-automation`
  v0.1.0). Just a manifest naming difference; no functional conflict. Deferred
  — no files touched, both plugins kept side by side per your request.
- **story-writer.** Not needed — see Round 2 above; the team never authors
  stories from notes, so this fa-qa-agent capability was never actually used.

---

### Change 7 — Ported automation-runner's rerun-in-isolation and defect drafting into `e2e-runner`

**File:** `QA Agent Updated/.claude/agents/e2e-runner.md`

**Why:** `e2e-runner` already matched fa-qa-agent's `automation-runner` on
basic triage (product bug / flaky / stale), but was missing two things old
always did: never trusting a single failed run before calling it a real bug,
and turning a confirmed-looking failure into something reviewable instead of
just a line in a summary.

**What changed:**
- **Mandatory rerun-in-isolation.** A failure is never classified as a
  confirmed product bug from one run. It's always rerun alone first
  (`--grep "<title>" --workers=1`, separate output file) — a failure that
  only reproduces in the full run is flaky, not a regression.
- **Richer, evidence-based classification** — expanded from 3 to 5
  categories (adding "Environment or data" and "Blocked" alongside product
  bug / test defect / flaky), each with the evidence that earns it and a
  confidence level, matching fa-qa-agent's table almost exactly.
- **Defect drafts, adapted to this repo's real layout.** For every "Suspected
  product bug" at High/Medium confidence, writes
  `scripts/<module-slug>/defects/DEF-<NN>_draft.md` (reusing the same
  `scripts/<module-slug>/` area Change 6 already established) — repro steps,
  expected vs. actual, environment, failing test. Status is always "Draft,
  not filed." Deliberately does **not** reuse fa-qa-agent's exact
  `output/defects/` path (this repo has no `output/` convention) and does
  **not** auto-file to Jira — filing one for real stays a separate, explicit
  step through `jira-ticket-manager`, which already has its own
  preview-and-confirm gate from Change 1.

**Net effect:** closes the `automation-runner` gap — the two things old did
that new didn't are now in `e2e-runner`, shaped to fit this repo instead of
copied verbatim.

---

## Reviewed, decided against

- **test-script-writer's CRX recording pipeline, specifically.** fa-qa-agent
  could turn a Playwright-CRX recording (a Chrome-extension version of
  Playwright's codegen recorder — click through a flow in a real browser, it
  generates matching Playwright code) into a spec, with a secret-scrubbing
  step. Deliberately **not building the CRX version**: this project's specs
  authenticate via `loginSF()` (JWT-based, `utils/auth.ts`), not a UI login,
  so recording anything via CRX would first require a slow manual UI login
  whose recorded steps have zero reuse value — they'd just be thrown away
  and replaced with the `loginSF()` call anyway.

---

### Change 8 — `/record-flow`: a recording aid that actually fits this repo's auth

**File:** `.claude/commands/record-flow.md` (new, repo-level)

**Why:** the CRX approach above was rejected, but the underlying need — get
Playwright locator code quickly for an unfamiliar flow, instead of
hand-writing every locator — is real, and this project already has an
informal way to do it: log in via the existing JWT helper, then drop into
`page.pause()` (which opens the Inspector with a Record toggle), perform the
flow, copy the generated code out. This also sidesteps a separate known
issue — `playwright test --debug` gets killed by this environment after
~20-45s, so `page.pause()` via a plain (non-`--debug`) run is the method
that actually works here. This command turns that tribal knowledge into a
repeatable scaffold instead of something someone has to remember how to set
up each time.

**What changed — covers the full lifecycle, not just setup:**
1. **Set up.** `/record-flow` inserts `loginSF(page)` + `page.pause()` into
   a **scratch file** — always a scratch file, never a real in-progress
   spec — either one the human already created themselves and names, or one
   created on request (in whatever folder they name, or
   `scripts/adhoc/_record_<module>_<timestamp>.spec.ts` by default, reusing
   the existing `scripts/adhoc/` convention). Either way it navigates to the
   module's real starting URL from the env vars `CLAUDE.md` already
   documents (e.g. `summitEventUrl`).
2. **Human records.** Runs it headed (never `--debug`), turns on Record in
   the Inspector, performs the flow, copies the generated code.
3. **Clean up.** The human pastes that raw code back, and the agent reworks
   it before it goes anywhere near a real spec: strips the recorded
   login/navigation (already handled by `loginSF()`), swaps in existing Page
   Object/helper calls wherever the recording duplicates something that
   already exists, replaces hardcoded recorded values with the module's
   data-driven `data/*.xlsx` pattern, wraps it in a properly titled/tagged
   `test()` block per `playwright-testing-rules`, and asks where the
   cleaned-up code actually belongs (never left in the scratch file) —
   reusing `/automate-testcase`'s Step 3 discovery rules rather than
   duplicating that logic. The scratch file is deleted once its code is
   moved out; nothing is committed without the human confirming first.
4. **A third case: continuing a partly-automated real spec.** Sometimes the
   file isn't a scratch file at all — it's a real, already-automated spec,
   and the ask is "keep recording from where this currently stops." Handled
   differently on purpose: no `loginSF()` is added (the real file already
   has its own), only a single `page.pause()` goes in — clearly commented as
   a temporary checkpoint — right after the last already-automated step, so
   running the file executes everything real up to that point before
   pausing (recording continues from the actual live state, not from
   scratch). Once the continuation is pasted back and cleaned up, it's
   appended directly after the checkpoint in that same file, and the
   temporary `page.pause()` is deleted — a real spec never keeps a
   manual-recording pause in committed code.

**Net effect:** closes the actual need behind the fa-qa-agent recording
gap, in the form that fits this repo, instead of leaving it unaddressed —
covering both "record something new" and "continue something already
half-built."

---

### Change 9 — A narrow, repo-wide memory file, scoped to only what's actually common across every case

**File:** `QA Agent Updated/.claude/qa-conventions.md` (new), plus a pointer
from `CLAUDE.md` and a read-step added to `/jira-testcases`,
`/automate-testcase`, and `/record-flow`.

**Why:** closing out the last open item from the original comparison —
fa-qa-agent's `start` remembered every setup answer forever; new had no
general equivalent, and Change 4 only closed the one concrete piece of this
(test-case id schemes) by replacing memory with discovery. Deliberately
**not** rebuilding the rest of old's broad profile system — per-module
things like ID schemes correctly stay discovered fresh each time, since they
vary by folder. What was actually missing was narrower: a small set of facts
that give the *same* answer everywhere, which were being silently
re-reasoned (or guessed inconsistently) on every run instead of remembered
once.

**What changed:** a new file holding exactly two repo-wide conventions,
pulled from the real tracker data (not invented):
- **Known automation blockers** — e.g. "no email-delivery (SFMC)
  verification infra exists in this suite" (real example: `UEP-147`/`UEP-148`),
  "SFMC/config-only stories have no Experience Cloud UI to test" (real
  example: `EMAIL-001`), "real assistive-technology verification can't be
  automated" (real example: `A11Y-001`, per the Manual QA Bucket). Reused
  automatically when the same gap applies, instead of re-reasoned from
  scratch — but always still stated explicitly, never silently applied.
- **`QA Purpose` vocabulary** — with an honest flag that the team's own real
  files disagree on what this column means (`SummitEventTestCases.xlsx` uses
  a short tag; the Releasewise QA Tracker uses a full sentence). Defaults to
  the short-tag style until a human resolves which is actually correct.

Also adds the **standing rule you asked for**: when a human says "remember
this for all future script builds" (or clearly means the same thing), the
file itself says to add a new entry there, confirm it in one line, and never
add it silently — so this memory can keep growing from real conversations,
not just this one-time setup.

**Net effect:** closes the last open item from the original comparison —
not by rebuilding fa-qa-agent's full profile system, but with something
narrower and more honest about what this repo's real files actually agree
(or disagree) on.

---

## Still open (not yet decided)

- **`automate-testcase` is still untested.** `/jira-testcases` was run live
  against a real story (`UEP-1019`, see Change 6) and verified end to end.
  `/automate-testcase` was not — the test story turned out to overlap
  existing `REG-013`/`REG-014` coverage, and testing it against a different,
  non-overlapping story was deliberately deferred. Try it on a real story
  before relying on it for actual spec generation.

**Reminder:** both `fa-qa-agent-0.3.1.zip` / `fa-qa-agent-0.3.1 (1).plugin`
and `QA Agent Updated` are still kept side by side, untouched, pending the
team walkthrough and a decision on retiring the old plugin.
