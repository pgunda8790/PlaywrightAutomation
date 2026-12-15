#!/usr/bin/env bash
# Evoke guardrail: block any Jira write (create/update/transition/comment/
# link/worklog) unless the tool call itself carries confirmed_by_user: true.
# This is a technical backstop behind the instruction-level gate in
# jira-ticket-manager/SKILL.md, jira-push-bulk/SKILL.md and CLAUDE.md: those
# tell the agent to ask the human before starting and before writing, but
# nothing stopped a call that skipped the ask. This hook does.
# Exit 2 blocks the tool call and returns the message to the agent.
#
# Deliberately avoids depending on python3 (not reliably present on every
# machine running this hook) — plain grep/sed only, same as the other
# block-*.sh guards' fallback path.
payload="$(cat)"

tool_name="$(printf '%s' "$payload" | sed -n 's/.*"tool_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)"

# Only writes need the flag; reads (search/get/list/etc.) are untouched.
case "$tool_name" in
  *jira_create_issue|*jira_batch_create_issues|*jira_update_issue|*jira_transition_issue|*jira_add_comment|*jira_create_issue_link|*jira_add_worklog) ;;
  *) exit 0 ;;
esac

if printf '%s' "$payload" | grep -Eq '"confirmed_by_user"[[:space:]]*:[[:space:]]*true'; then
  exit 0
fi

echo "BLOCKED by Evoke guardrail (block-jira-unconfirmed-write): '$tool_name' was called without confirmed_by_user: true. Show the human what this will do in Jira, wait for an explicit go-ahead on that specific action, then retry the call with confirmed_by_user: true." >&2
exit 2
