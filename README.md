# Linglot Assistant

A Zalo housekeeping bot for the Linglot English center. It handles routine work (group
registry, control-room broadcasts, reminders, grading help) so staff do not have to.

**Status:** Phase 0 (base platform) and Phase 1 (the weekly rhythm) are built. Family-facing features start in
draft mode and are switched on one by one.

## Where things are

- `docs/architecture.md` : start here: how the system is built and why
- `docs/design/` : how Vinh behaves, and the Zoom attendance contract
- `docs/features/` : one document per feature
- `docs/plans/needs-from-tri.md` : open questions
- `docs/archive/` : original designs and phase plans (history)
- `docs/reference/` : the center's rules the bot follows
- `docs/huong-dan/` : step-by-step guides for people, in Vietnamese (added during Phase 0)
- `changes/` : plain-language note for every change
- `AGENTS.md` : the process any AI agent must follow when changing this repo

## Develop

Needs Node 24.24.0 (see `.nvmrc`).

```
npm ci
npm run check
```
