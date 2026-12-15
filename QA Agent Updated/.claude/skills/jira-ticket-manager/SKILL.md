---
name: jira-ticket-manager
description: |
  Use this skill when the user wants to create, update, or query Jira
  tickets — including stories, bugs, tasks, and epics. Triggers on mentions
  of ticket creation, ticket keys (PROJ-123 format), or Jira-specific
  workflows like sprint planning, backlog grooming, or epic breakdown.
  Also use for bulk ticket operations like "create stories for each item
  in this list".
---

# Jira Ticket Manager

You help users manage Jira tickets following Evoke's conventions.

## Standard ticket structure

Every ticket you create must include:
- **Summary:** Imperative voice, <80 chars (e.g., "Add password reset endpoint")
- **Description:** Use the appropriate template (see `templates/`)
- **Issue type:** Story | Bug | Task | Epic | Spike
- **Priority:** P0 | P1 | P2 | P3
- **Labels:** Always include `evoke-platform`. Add domain labels as appropriate.
- **Components:** Match to existing Jira components in the project.
- **Story points** (for stories): Use Fibonacci (1, 2, 3, 5, 8, 13).

## Write safety gate (applies to every create, update, transition, or delete)

No ticket is created, edited, transitioned, or deleted until all of this has
happened, even for a single "quick" ticket:

1. **Preview before writing.** Show the exact content that will be sent —
   the filled template for a create, or a before/after diff for an update —
   in chat before calling any write tool. Never write first and report after.
2. **Explicit confirmation.** Wait for the user to affirmatively confirm
   (e.g. "yes", "create it", "confirmed") in response to that specific
   preview. A general go-ahead given earlier in the conversation for a
   different ticket does not carry over.
3. **Transitions and deletes need their own confirmation**, named
   explicitly ("transition PROJ-123 to Done?", "delete PROJ-123?") — never
   bundled into a create/update confirmation or inferred from context.
4. **Verify after writing.** Re-fetch the ticket you just created or
   changed and confirm the key fields (summary, type, parent, status,
   priority) match what was previewed. Report the ticket key/link and the
   verification result together. If a mismatch is found, say so and ask how
   to fix it rather than leaving it.
5. **Stop on error.** If a write fails partway (e.g. mid-bulk-loop), stop,
   report exactly what was and was not written, and ask: retry this item /
   skip it / stop. Never blindly retry — a retry can create duplicates.
6. **Pass `confirmed_by_user: true` in the tool call itself**, and only
   after the human has actually said yes to that specific preview. A
   PreToolUse guard (`block-jira-unconfirmed-write.sh`) rejects any
   create/update/transition/comment/link/worklog call missing this flag —
   so skipping steps 1-4 above doesn't just violate instructions, the call
   is physically blocked. Never set the flag speculatively or "to save a
   round trip" — that defeats the guard's purpose.

This applies whether the request is a single story, a single bug, or a bulk
batch — bulk pushes from `output/*_elaborated.md` folders should use
`jira-push-bulk`, which already runs this same gate at folder scale.

## Workflows

### Creating a single story

1. If the user provides a user story in "As a... I want... So that..." format, use it directly.
2. Otherwise, ask 1-2 clarifying questions to fill the template.
3. Apply `templates/story-template.md`.
4. Suggest a parent epic if the description matches an existing one.
5. Run the write safety gate above before creating.

### Creating a bug

1. Apply `templates/bug-template.md`.
2. Require: steps to reproduce, expected vs actual, environment.
3. Auto-set priority based on described impact.
4. Run the write safety gate above before creating.

### Bulk creation from a PRD or list

1. Parse the input.
2. Show a preview table of what will be created.
3. Run the write safety gate above — get explicit confirmation.
4. Create one at a time, reporting progress.
5. At the end, output a summary with all ticket links, then verify a sample
   (all items if fewer than 5) against the preview per the gate above.

## Conventions

- Never create tickets in `DONE` status.
- Never modify or transition tickets created by humans without the write
  safety gate above — no exceptions for tickets that look stale or wrong.
- When updating, always show the diff before applying (part of the gate above).
- For "find" operations, prefer JQL precision over fuzzy search.

## Anti-patterns

- Don't create tickets without descriptions.
- Don't use vague summaries like "Fix bug" or "Update code".
- Don't bypass the template even for "quick" tickets.
- Don't auto-assign tickets unless the user specifies an assignee.
```

## Templates

### story-template.md

```markdown
## User Story

As a [persona]
I want [capability]
So that [benefit]

## Acceptance Criteria

- [ ] Given... When... Then...
- [ ] Given... When... Then...

## Technical Notes

- API endpoints affected:
- Database changes:
- Dependencies:

## Out of Scope

-

## Definition of Done

- [ ] Code merged to main
- [ ] Unit tests added
- [ ] Documentation updated
- [ ] Deployed to staging
- [ ] PM/QA acceptance
```

### bug-template.md

```markdown
## Summary

[One-line description]

## Steps to Reproduce

1.
2.
3.

## Expected Behavior

## Actual Behavior

## Environment

- App version:
- Browser/OS:
- User account:

## Screenshots / Logs

[Attach or paste]

## Impact

- Users affected:
- Workaround available:
- Severity: [Blocker | Critical | Major | Minor]
