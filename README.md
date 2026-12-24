# Linglot Assistant

A Zalo assistant for the Linglot online English centre. It speaks as "Vinh" on the centre's shared Zalo account:
reminds classes, chases homework, reminds teachers, marks workbooks for the teachers to pass on, posts the weekly tables,
and asks a person whenever judgement is needed. Each feature starts in drafts until the centre switches Vinh on.

## Documents

Everything is listed in [docs/README.md](docs/README.md): guides in Vietnamese and English, one page per feature, how it is
built. To change something, start with [AGENTS.md](AGENTS.md).

## Develop

Node 24.24.0 (`.nvmrc`):

```
npm ci
npm run check
```
