# Linglot Assistant

A Zalo assistant for the Linglot online English centre. It speaks as "Vinh" on the centre's shared Zalo account:
reminds classes, chases homework, reminds teachers, marks workbooks for the teachers to pass on, posts the weekly tables,
and asks a person whenever judgement is needed. Every feature is built; each starts in drafts until the centre switches
Vinh on.

## Where things are

- [AGENTS.md](AGENTS.md): how changes to this repo are made
- [docs/architecture.md](docs/architecture.md): how the system is built
- [docs/design/](docs/design/): how Vinh behaves, and the planned Zoom attendance contract
- [docs/features/](docs/features/): one page per feature
- [docs/huong-dan/](docs/huong-dan/) and [docs/guides/](docs/guides/): guides for the centre, in Vietnamese and English
- [docs/reference/](docs/reference/): the centre's rules
- [docs/needs-from-tri.md](docs/needs-from-tri.md): open questions
- [changes/](changes/README.md): a plain-language note for every change

## Develop

Node 24.24.0 (`.nvmrc`):

```
npm ci
npm run check
```
