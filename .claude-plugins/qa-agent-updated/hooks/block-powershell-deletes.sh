#!/usr/bin/env bash
# Evoke guardrail: block PowerShell/cmd forced or recursive deletes (PreToolUse).
# Exit 2 blocks the tool call and returns the message to the agent.
payload="$(cat)"
ps_rm='(remove-item|(^|[^a-z0-9_-])(ri|rm|del|erase|rmdir|rd))[[:space:]][^|;&]*[[:space:]]-(rec|fo)'
cmd_rm='(^|[^a-z0-9_-])(del|erase|rd|rmdir)[[:space:]][^|;&]*/[sf]([[:space:]]|"|$)'
net_rm='directory\]::delete\([^)]*\$true'
if printf '%s' "$payload" | grep -Eiq "$ps_rm|$cmd_rm|$net_rm"; then
  echo "BLOCKED by Evoke guardrail (block-powershell-force-deletes): a forced or recursive delete (Remove-Item -Recurse/-Force, rd /s, del /s /f) is not permitted from the agent. If this is truly intended, run it yourself in a terminal." >&2
  exit 2
fi
exit 0
