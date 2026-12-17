# Change notes

Every change that touches `packages/`, `apps/`, `packs/` or `installer/` adds one note here.
CI refuses to release without it. Notes are how Tri and cô Hà see, in plain words, what changed
and why. The update screen of the bot shows them too.

File name: `changes/YYYY-MM-DD-<slug>.md` (date of the change, lowercase slug with hyphens).

```
---
kind: feature
---
Bot nhắc lịch học vào 18:00 hôm trước. Chỉ dành cho lớp B1.
Lý do: cô Hà yêu cầu ngày 20/12.
```

`kind` is one of:

| kind | use for |
|---|---|
| `feature` | a new feature (it starts in shadow mode) |
| `fix` | a bug fixed |
| `content` | wording, default times, thresholds, templates |
| `core` | anything under `packages/`: Tri reads these first |
| `internal` | tooling, tests, docs, no visible change |

The body is plain Vietnamese: what changed, for whom, why. If you added a dependency, say why.
