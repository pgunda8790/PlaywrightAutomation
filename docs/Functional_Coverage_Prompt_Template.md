# Functional Coverage Document — Reusable Prompt Template

## How to use this
1. Open Claude Code **at the root of your automation repo** (the folder containing the Playwright tests) — not an empty folder.
2. Copy the prompt block below into a new message.
3. Edit **only the Inputs block at the very top of the prompt** (4 lines). Everything below it refers back to those 4 lines — don't touch it.
4. Send it. Claude will read the test code, build the coverage matrix, and generate a `.docx` file.
5. Reuse this same template for every module — just swap the Inputs block.

If you don't have a requirements/user-story doc for a module, set the requirements doc line to `none` — Claude will infer gaps from the code instead (page objects, UI locators, API calls that exist but aren't exercised by any test) and will clearly label those as inferred, not confirmed.

**Requirements doc naming convention:** `docs/<ModuleName>Requirements.<ext>` (e.g. `docs/OrientationRequirements.docx`). The extension can vary (.docx, .md, .pdf) — the prompt checks for it by module name and any common extension rather than requiring an exact match.

**Output is always .docx**, regardless of what format the requirements doc happens to be in.

---

## Prompt

```
=== INPUTS — edit only these 4 lines, then run the whole prompt as-is ===
Module name: Orientation
Module test path: tests/orientationSmoke
Requirements doc path: docs/OrientationRequirements.docx   (use "none" if not available)
Output folder: docs/Orientation/
===========================================================================

You are generating a Functional Coverage Document for the module named above,
based on our Playwright test automation. Everywhere below that says "above," it
means the corresponding value in the Inputs block — do not ask me to repeat them.

Step 1 — Discover and read test code
- Locate all automated Playwright spec files (*.spec.ts / *.spec.js) under the
  module test path given above (if that exact path doesn't exist, search the repo
  for files/folders matching the module name above).
- Also read any Page Object classes, fixtures (including custom fixtures extending
  `test`), and helper files those specs depend on, so you understand what each test
  actually exercises — UI actions via locators (`page.locator`, `getByRole`,
  `getByTestId`, etc.), assertions (`expect(...)`), and any API calls made via
  Playwright's `request` context — not just the test title.
- Check `playwright.config.ts` for project/browser configuration relevant to this
  module (e.g. if it runs across multiple browsers or viewports) and note it in
  Assumptions if relevant.

Step 2 — Extract functional scenarios
For every test (`test.describe` block + `test(...)` case), extract:
- Feature / sub-feature area (infer from folder structure, describe block names, or
  Page Object class names)
- Scenario description in plain functional/business language, written the way a QA
  analyst would describe it — not code jargon
  (e.g. "User cannot proceed past orientation without accepting the agreement")
- Scenario type: Positive / Negative / Boundary-Edge / Validation
- Test file name + test title (for traceability back to code)
- Priority (High/Medium/Low) — infer from business criticality if not explicit
  (blocking flows, data integrity, compliance steps = High)

Step 3 — Gap analysis
- If the requirements doc path above is not "none": look for it at that exact path.
  If not found there, check for `docs/<module name above>Requirements.*` (any
  common extension — .docx, .md, .pdf) before giving up on it. Once found, read it
  and cross-reference every requirement / user story / manual test case against the
  scenarios extracted in Step 2. Anything with no matching automated scenario →
  "Not Automated (Gap)".
- If the requirements doc path above is "none" (or no matching file exists): infer
  the module's likely functional surface from the code itself — buttons, form
  fields, validation messages, and API routes referenced in Page
  Objects/fixtures/locators but never exercised by a test. Flag these as
  "Potential Gap — inferred from code, needs SME confirmation." Do NOT present
  code-inferred gaps with the same confidence as requirement-based gaps — label the
  distinction explicitly in the document.

Step 4 — Build the coverage matrix
Produce a table with these columns:
| Feature Area | Functional Scenario | Type | Priority | Automation Status | Test File / Test Name | Notes |

Automation Status values: Automated | Not Automated (Gap) | Manual Only

Step 5 — Summarize
- Total scenarios found, count automated vs. gap, and coverage % per feature area
  (automated / (automated + gap)).
- Call out the top 3-5 highest-priority gaps.

Step 6 — Generate the deliverable
Create the final document as a Word (.docx) file — this format is required
regardless of what format the requirements doc (if any) was in — titled
"Functional Coverage Report – <module name above>" with these sections:
1. Document Info (Module, Date, Prepared by, Automation repo/branch)
2. Purpose & Scope (1 short paragraph)
3. Module Overview (2-3 sentences on what the module does, inferred from code/docs)
4. Functional Coverage Matrix (table from Step 4)
5. Coverage Summary (counts + % automated per feature area)
6. Identified Gaps & Recommendations
7. Assumptions & Limitations (state plainly whether gap analysis was
   requirements-based or code-inferred, since that affects how much to trust it)

Save the file to the output folder above as:
<module name above> Functional Coverage.docx

If the test path is empty, ambiguous, or matches multiple unrelated folders, stop
and ask me to clarify before generating anything.
```

---

## Reusing for another module
Only ever edit the Inputs block at the top of the prompt. For License Assignment, it would read:

```
=== INPUTS — edit only these 4 lines, then run the whole prompt as-is ===
Module name: License Assignment
Module test path: tests/licenseAssignment
Requirements doc path: none
Output folder: docs/license assignment/
===========================================================================
```
→ generates `docs/license assignment/License Assignment Functional Coverage.docx`

Note: as of 2026-11-27 each module's coverage doc lives in its own subfolder under `docs/` (`docs/Summit/`, `docs/Case Management/`, `docs/Orientation/`, `docs/license assignment/`, `docs/Ugrad/`), not flat in `docs/` — set the Output folder line to match the target module's subfolder.

## Rolling this out to teammates
- Keep this file in a shared location (repo `/docs` folder or wiki) so it doesn't drift into separate copies.
- The only thing anyone should ever edit is the Inputs block — the instructions below it stay fixed so every module's document comes out in the same format and is comparable across the team.
- If a requirements/user-story doc becomes available later for a module, re-run with it filled in to upgrade the gap analysis from "inferred" to "confirmed."
