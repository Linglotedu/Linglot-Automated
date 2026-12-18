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
<!-- en -->
The bot reminds about classes at 18:00 the day before. Only for the B1 classes.
Why: cô Hà asked on 20/12.
```

`kind` is one of:

| kind | use for |
|---|---|
| `feature` | a new feature (it starts in shadow mode) |
| `fix` | a bug fixed |
| `content` | wording, default times, thresholds, templates |
| `core` | anything under `packages/`: Tri reads these first |
| `internal` | tooling, tests, docs, no visible change |

The body is bilingual, like everything people read: plain Vietnamese first (what changed, for whom, why), then a
line `<!-- en -->` on its own and the same in plain English. Either part may have several paragraphs: only the marker
splits them. The release notes put every note's Vietnamese under `<!-- vi -->` and its English under `<!-- en -->`, and
the update screen shows each reader their language. If you added a dependency, say why (in both).

## Where the notes go

- CI (`node dist/scripts/scripts/repo-checks/changes-cli.js`) fails a push that touches shipped code
  without adding a note, or adds one without a valid `kind` or with an empty body.
- The release workflow collects the notes added since the previous release and groups them under
  "Thay đổi lõi", "Tính năng mới", "Sửa lỗi", "Nội dung và mặc định", "Nội bộ" in the GitHub release.
- On the machine, "Bảo trì → Cập nhật bây giờ" shows "Ghi chú cập nhật": one line per release
  between the running version and the new one ("Bản <version>: <body>"). Cô Hà and the staff read
  them there, so write the body for them in both languages: short sentences, no code names.
- A note is never edited after its release; a correction is a new note.
