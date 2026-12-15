---
name: enhance-requirement
description: Turn the one-page business requirement in REQUIREMENT.md into an engineering-ready specification at docs/SPEC.md, with an explicit assumptions register and open questions. Run this first, before any code exists.
allowed-tools: Read, Grep, Glob, Write, Edit, Agent(requirements-analyst)
---

# Stage 1 — Enhance the requirement

**Input:** `REQUIREMENT.md` (one page, deliberately thin)
**Output:** `docs/SPEC.md` (engineering-ready)
**Owner:** the `requirements-analyst` subagent

## Steps

1. Read `REQUIREMENT.md` and confirm it exists. If `docs/SPEC.md` already exists, say so and ask
   whether to regenerate before overwriting it.
2. Delegate to the `requirements-analyst` subagent with this brief:

   > Analyse `REQUIREMENT.md` against the standards in `CLAUDE.md`. Produce `docs/SPEC.md` following
   > the template below. Your priority is the assumptions register and the open questions — find
   > every value, rule and ordering the requirement fails to state. Give every functional requirement
   > a traceable id and at least one Given/When/Then acceptance criterion with concrete numbers.
   > Include one fully worked numeric example of the calculation.
   >
   > Use this structure for `docs/SPEC.md`. Keep every section; write "None" rather than deleting one.

   ```
   # <Service Name> — Functional & Technical Specification

   | | |
   |---|---|
   | **Version** | 1.0 |
   | **Source requirement** | `REQUIREMENT.md` v0.1 |
   | **Status** | Draft for review |
   | **Prepared by** | requirements-analyst (Claude Code) |

   ## 1. Executive summary

   Five lines maximum, written for a delivery manager: what is being built, the single most important
   design decision, and the biggest open risk.

   ## 2. Scope

   **In scope** — bullets. **Out of scope for v1** — bullets, carried forward from the requirement.
   **Deferred** — things out of scope now that will require rework later; name the rework.

   ## 3. Requirement traceability

   | ID | Requirement | Source | Interpretation | Status |
   |---|---|---|---|---|
   | FR-1 | | REQUIREMENT.md §3.1 | | Specified / Assumption / Blocked |

   ## 4. Assumptions register

   Every value the requirement did not state. This table is binding on the implementation.

   | ID | Gap in the requirement | Assumed value / rule | Rationale | Impact if wrong |
   |---|---|---|---|---|
   | A-1 | | | | High / Medium / Low |

   ## 5. Open questions

   Only items where guessing would materially change the commercial answer.

   | ID | Question | Why it matters | Who decides | Assumed until answered |
   |---|---|---|---|---|
   | Q-1 | | | | |

   ## 6. Domain model

   Entities with fields, types, units, constraints and whether each is required.

   | Entity | Field | Type | Unit | Constraint | Required |
   |---|---|---|---|---|---|

   Add a Mermaid `erDiagram` or `classDiagram` if relationships are non-obvious.

   ## 7. Reference data

   The matrices and tables the calculation depends on, as configuration rather than prose.

   ### 7.1 Complexity — effort matrix
   ### 7.2 Role mix
   ### 7.3 Rate card (by role × location)
   ### 7.4 Defaults (contingency, discount, currency, rounding)

   ## 8. Calculation specification

   Ordered, numbered steps. State the base each percentage applies to. State the rounding rule and
   where it is applied — once, at the end, or per step.

   ### 8.1 Worked example

   A complete input, the value after every step, and the final output. A developer must be able to
   reproduce this by hand. This example becomes a regression test.

   ## 9. API contract

   | Method | Path | Purpose | Success | Errors |
   |---|---|---|---|---|

   For each endpoint: request body with field types, response body, and example JSON for both.

   ## 10. Validation rules

   | Field | Rule | On violation |
   |---|---|---|

   ## 11. Error model

   The problem-detail shape and the mapping from domain condition → HTTP status → `title`.

   ## 12. Edge cases and boundaries

   | # | Case | Expected behaviour |
   |---|---|---|

   ## 13. Non-functional requirements

   Each one quantified and measurable. Replace vague source wording with a number and state that you
   did so in the assumptions register.

   ## 14. Acceptance criteria

   ```
   AC-1 (FR-1)
     Given <concrete state>
     When  <concrete action with real values>
     Then  <observable outcome with real values>
   ```

   ## 15. Risks and dependencies

   | ID | Risk | Likelihood | Impact | Mitigation |
   |---|---|---|---|---|
   ```

3. When it returns, read `docs/SPEC.md` yourself and check it against the review checklist below.
   If anything is missing, send the agent back for that specific item rather than patching the spec
   silently.

   ### Spec review checklist

   Run through this before accepting `docs/SPEC.md`. Each item is either satisfied or sent back.

   **Completeness**
   - Every numbered requirement in `REQUIREMENT.md` appears in the traceability table.
   - No requirement has been silently widened or dropped.
   - Every section of the template is present.

   **The assumptions register — the part that matters**
   - Every number the requirement failed to state appears here, not only in the calculation prose.
   - Each row has a rationale, not just a value.
   - Impact is rated, and at least one row is rated High. (If nothing is High, the analysis is
     probably shallow — a costing rule that nobody stated is always commercially material.)
   - No number appears anywhere in the spec that is not either in the requirement or in this table.

   **Calculation**
   - Steps are ordered and each percentage names the base it applies to.
   - The rounding rule is named (half-up, banker's, truncate) and its application point is stated.
   - The worked example is arithmetically correct — check it by hand.
   - The worked example's inputs are realistic, not all-ones.

   **Contract**
   - Every endpoint has method, path, status codes and example request and response JSON.
   - The error shape is specified once and reused.
   - Validation table covers every field in every request body.

   **Testability**
   - Every functional requirement has at least one acceptance criterion.
   - Every criterion uses concrete values — no "a valid estimate", no "an appropriate total".
   - Edge cases include the empty collection, the single element and the stated maximum.

   **Non-functional**
   - Every vague adjective from the requirement ("typical", "fast", "small") is replaced by a
     number, and the substitution is recorded as an assumption.

4. Report to the user, in this shape:
   - Requirements specified, assumptions registered, open questions raised — as counts.
   - The three assumptions with the largest commercial impact if wrong.
   - The open questions that need a human decision before the build stage.

## Why this stage exists

A one-page requirement is not a defect — it is how requirements actually arrive. The failure mode is
an engineer, or a coding agent, quietly filling the gaps with invented numbers and nobody noticing
until the client's finance team disagrees with the total. This stage converts silent assumptions into
a written, reviewable register. That artefact is what makes the rest of the run auditable.
