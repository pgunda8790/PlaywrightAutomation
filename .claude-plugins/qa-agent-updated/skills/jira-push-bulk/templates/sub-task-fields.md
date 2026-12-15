## Test Cases → Jira Sub-tasks

Each test case row becomes one sub-task under the parent Story.

| Test Case Field | Jira Sub-task Field |
|---|---|
| `TC-<ID>` + Title | `summary` |
| Category | `labels` (e.g. `positive`, `negative`, `edge`, `integration`, `ui`) |
| Full TC table | `description` |
| Priority | `priority` |
| Story ID | `parent` |
