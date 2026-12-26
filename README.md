# Linglot Assistant

A Zalo assistant for the Linglot online English centre. It speaks as "Vinh" on the centre's shared Zalo account.

- **Students**: reminds them of lessons and of homework still missing, and notes what they hand in. In families' groups he
  only sends and likes; the teachers do the talking.
- **Teachers**: marks Workbooks for them to check and pass on, brings them families' questions and absences, reminds them of
  lesson links, reports and marking.
- **The management**: takes orders in ordinary words, keeps each class's homework statistics, prepares the weekly tables, and
  asks whenever a person has to decide.

What he would send to a class, its families or its teachers stays a draft until the centre starts him for that class. One bot
runs on one server and installs each new release at 03:00 ([server](docs/server.md)).

## Documents

Everything is listed in [docs/README.md](docs/README.md): guides in Vietnamese and English, one page per feature, how it is
built. To change something, start with [AGENTS.md](AGENTS.md).

## Develop

Node 24.24.0 (`.nvmrc`):

```
npm ci
npm run check
```
