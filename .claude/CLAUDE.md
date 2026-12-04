# Octoroster: notes for Claude

## Spec-driven development docs live in `docs/`

All spec-driven-development artifacts go in `docs/`, **not** in the repo root, `spec/`, or `tasks/`. This overrides the agent-skills plugin defaults.

| Artifact | Path |
| --- | --- |
| Background design | `docs/DESIGN.md` |
| Current spec (source of truth) | `docs/SPEC.md` |
| Delta specs for follow-up changes | `docs/SPEC-<change-slug>.md` |
| Implementation plan | `docs/plan.md` |
| Task list | `docs/todo.md` |

When a skill or command (e.g. `/agent-skills:spec`, planning, `/build`) defaults to root-level or `tasks/` paths, read and write the `docs/` paths above instead.

## Code style

Indent all files with **2 spaces** (never 4 spaces or tabs). Full style rules are in `docs/SPEC.md` § Code Style.

## Commits

Never commit without the user's go-ahead. After finishing each task from `docs/todo.md` (checks passing), stop and summarize the changes. Wait for the user to review them and explicitly ask for the commit. Don't start the next task until they say so.

## Spec

Read `docs/SPEC.md` before working on the code. Its Boundaries section (Always / Ask first / Never) applies to all work in this repo.
