## Elaborated Story → Jira Story

| Markdown Section | Jira Field | Notes |
|---|---|---|
| Title (H1) | `summary` | Plain text |
| Story Statement | `description` (top) | "As a / I want / So that" block |
| Background & Context | `description` | Paragraph |
| Acceptance Criteria | `description` | h2 + numbered list per AC |
| Out of Scope | `description` | h2 + bullet list |
| Technical Notes | `description` | h2 + table |
| Dependencies | `description` | h2 + table |
| Definition of Done | `description` | h2 + checklist |
| Story Header > Priority | `priority` | High / Medium / Low |
| Story Header > Epic | `customfield_10014` | Epic Link (Jira Cloud) |
| Story ID (e.g. FIN-8751) | `labels` | Tag for traceability |

### ADF formatting cheat sheet

```
h2. Acceptance Criteria

*AC-1: Title*
* Given <precondition>
* When <action>
* Then <expected outcome>
```
