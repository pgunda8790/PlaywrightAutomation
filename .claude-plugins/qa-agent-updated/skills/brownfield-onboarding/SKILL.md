---
name: brownfield-onboarding
description: "Bootstraps the agent into an existing codebase: discovery first, project context second, code changes last."
---
# Brownfield onboarding playbook

Use this skill when this kit has just been installed into an existing
codebase, before the first task.

## Step 1 — Run discovery

Dispatch the **Discovery Agent** to analyze the repository (read-only) and
produce the project context document. It should capture:

- Languages, frameworks, and versions actually in use.
- The module/package layout and what each area owns.
- Build, test, and run commands that actually work.
- Conventions observed in the code (naming, error handling, test style).
- Known hot spots: large files, low-coverage areas, TODO clusters.

## Step 2 — Confirm the context with the human

Show the human the generated context and ask what discovery cannot see:
deploy process, environments, team conventions not visible in code, areas
that are off-limits. Record the answers in the context document.

## Step 3 — Work within what exists

- Match the codebase's existing patterns; do not import your own defaults.
- Smallest change that achieves the task — no drive-by refactors.
- Before changing shared code, find its callers and note the blast radius in
  your plan.
- Add or extend tests in the project's existing test style.

To plan a task, delegate to the `planner` agent: hand it the task and the
project context, and it returns ordered tasks with file paths and the callers
of any shared code it changes. The planner is read-only, so you write its
tasks into `.agent/plan.md`.
