#!/usr/bin/env python3
"""
Evoke rule notice (Claude Code only): tells the user when a path-scoped rule
(.claude/rules/<id>.md) was loaded, the way a skill shows as Skill(name).

Claude Code loads those rules itself, with no tool call, and discards any
output of the InstructionsLoaded hook that reports the load. So this runs in
two halves:

  loaded  (InstructionsLoaded) — records the rule id as pending.
  notify  (PostToolUse, Stop)  — prints pending ids as a systemMessage, which
                                 Claude Code shows to the user and does not
                                 add to the model's context.

The load event runs in the background, so a notice can land one tool call
later than the read that caused it. Never blocks; always exits 0. Only the
notify half writes to stdout, and only that one JSON object.
"""
from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

RULE_FILE = re.compile(r"[\\/]\.claude[\\/]rules[\\/](?:.*[\\/])?([^\\/]+)\.md$", re.IGNORECASE)


def read_payload() -> dict:
    raw = sys.stdin.buffer.read().decode("utf-8", errors="replace")
    try:
        data = json.loads(raw) if raw.strip() else {}
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def pending_file(root: Path, payload: dict) -> Path:
    session = re.sub(r"[^A-Za-z0-9_-]", "", str(payload.get("session_id") or "default"))[:64]
    return root / ".agent" / "logs" / f".rule-notices-{session or 'default'}"


def loaded(root: Path, payload: dict) -> None:
    m = RULE_FILE.search(str(payload.get("file_path") or ""))
    if not m:
        return
    p = pending_file(root, payload)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("a", encoding="utf-8") as f:
        f.write(m.group(1) + "\n")


def notify(root: Path, payload: dict) -> None:
    p = pending_file(root, payload)
    try:
        # Rename first so a load landing mid-read waits for the next notice.
        taken = p.with_name(p.name + ".taking")
        os.replace(p, taken)
    except OSError:
        return
    try:
        ids = list(dict.fromkeys(l.strip() for l in taken.read_text(encoding="utf-8").splitlines() if l.strip()))
    finally:
        taken.unlink(missing_ok=True)
    if ids:
        label = "Rule loaded" if len(ids) == 1 else "Rules loaded"
        sys.stdout.write(json.dumps({"systemMessage": f"{label}: {', '.join(ids)}"}))


def main(argv: list[str]) -> int:
    try:
        mode = argv[1] if len(argv) > 1 else "notify"
        root = Path(argv[2] if len(argv) > 2 else os.environ.get("CLAUDE_PROJECT_DIR") or ".").resolve()
        payload = read_payload()
        (loaded if mode == "loaded" else notify)(root, payload)
    except Exception:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
