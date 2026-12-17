# Linglot Assistant

A Zalo housekeeping bot for the Linglot English center. It handles routine work (group
registry, control-room broadcasts, reminders, grading help) so staff do not have to.

**Status:** Phase 0 (base platform) in progress. No feature talks to students yet.

## Where things are

- `docs/design/` : design documents (base platform, feature architecture, assistant overview)
- `docs/plans/` : implementation plans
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
