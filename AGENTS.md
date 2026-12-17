# AGENTS.md: how any agent works in this repo

Who asks you for things:
- **Tri** (builder, technical).
- **cô Thu Hà** (owner, not technical). She asks for changes in Vietnamese and cannot review code.
  Explain in plain Vietnamese, one question at a time, no jargon.

Everything a person sees (every message the bot sends, every admin page text, every change note and
guide) is **Vietnamese with diacritics (NFC)**. Code, identifiers, commit messages and developer docs
are English. Use invented names in tests; never put real student names or class data in the repo.

## Process for every request from a person

1. **Understand.** Restate the request in plain Vietnamese and get the requester's "đúng rồi" before
   touching anything. Never guess business rules.
2. **Is it a setting?** If it is a runtime value (a time for one class, a feature mode, a timetable),
   tell the requester how to change it on the admin page or in the control room. No code.
3. **Trace to the rules.** Find the article in `docs/reference/`. A new rule is added there first,
   with the date and who asked.
4. **Document first.** Create or update `docs/features/<id>.md` from `docs/features/_template.md`:
   purpose, who it serves, when it runs, exact Vietnamese messages, approvals, what can go wrong, how
   to switch it off.
5. **Stay in the lane.** Content = config defaults and templates only. Code = only inside
   `packs/linglot/` unless the core truly lacks something; then stop and tell Tri.
6. **Test.** Tests for the new behaviour, including a simulated week. `npm run check` must pass.
7. **Ship safely.** A new feature starts in `shadow` mode. Never change a running feature's mode in a
   commit; modes are runtime settings.
8. **Record.** Add a change note (below), commit with a clear English message, push to `main`, then
   check that CI went green and the release appeared. If CI is red, fix it before anything else.
9. **Explain.** Tell the requester what changed, that it will appear in "Cập nhật Linglot", what they
   will see in shadow mode, and how to turn it on after a week.

## Care rules

- **Content** (wording, default times, thresholds, templates): update the feature doc and tests.
- **Code** (new feature, changed logic): also pass a simulated week and write the change note.
- Changes under `packages/` are the core: mark the note `kind: core` so Tri sees it first.
- Update the matching guide in `docs/huong-dan/` whenever behaviour people rely on changes. A change
  without its guide update is incomplete.

## Change notes

Any change touching `packages/`, `apps/`, `packs/` or `installer/` needs a new
`changes/YYYY-MM-DD-<slug>.md` with front matter `kind: feature|fix|content|core|internal` and a
plain-Vietnamese body (what changed, for whom, why; say why if you add a dependency). See
`changes/README.md`. CI fails without it.

## Commands

- `npm run check`: type-check, lint (with boundary rules), tests and repo checks. This is what CI runs
  on Linux; run it before every push.
- Use Node 24.24.0 (`.nvmrc`).

## Never

- Work under `C:\Linglot\`, or read `data\`, secrets or the Zalo session.
- Sign in to the production Zalo account from a development clone.
- Send real messages anywhere except the test group "Linglot – Thử nghiệm".
- Push with CI red, force-push, or rewrite history.
- Disable tests or lint rules.
- Add a dependency without saying why in the change note.
- Name or credit an AI or model in a commit, branch, tag, file or doc (the one-line `CLAUDE.md` is the
  only exception).
