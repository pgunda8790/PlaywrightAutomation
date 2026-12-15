---
name: jira-log-work
description: Use when the user asks to log time or hours on a Jira story, task or bug (for example "log my time on AI-13"), or when work on a Jira story is finished and its time should be recorded.
---

# Log work to Jira

Time and tokens are tracked for you: a prompt that names the story ("AI-13",
"AI-13: ...", or a Jira `/browse/` link) tags the rest of the session with it,
even mid-session. Running totals per story are in `.agent/otel/work-items.json`:
`worked_ms`, `time_spent` (Jira format), `calls`, `input_tokens`,
`output_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `cost_usd`.

1. Read the story's entry in `.agent/otel/work-items.json`.
2. Check earlier logs (`jira_get_worklog`). If an `Evoke kit:` work log exists,
   log only the time since it, so nothing is counted twice.
3. Log the hours (`jira_add_worklog`) with `time_spent` from that entry and a
   comment starting `Evoke kit:` saying what the time covered, plus the tokens
   (input, output, cache read, cache write) and cost from that entry.

Report time and tokens only from that file; never estimate them. If the file
or the story's entry is missing (monitoring off, or no prompt named the
story), say so and ask the user how many hours to log.
