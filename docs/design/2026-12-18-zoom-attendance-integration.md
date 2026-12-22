# Zoom attendance in the staff group: handoff contract (planned)

Status: **planned, nothing is built on the bot side.** The writer is a separate private tool (`zoom-class-auto`); the two
repos never import each other's code and share only the file format below.

## 1. What it does

A pack feature `zoom-attendance` will post attendance in the staff group:

- **First report**, 7 minutes after the scheduled start, one line per class: `B2.11 vắng <tên> ạ`, or `B2.11 đủ ạ`.
- **Joined later:** `<tên> vào rồi ạ`, once per student; joins within about a minute are combined.
- Only who is missing and who came: never links, waiting rooms or errors.

A staff-group feature: family quiet hours do not apply, send limits do. It starts in `shadow`. The target group is pinned by
id in settings, never found by name.

## 2. Handoff contract `linglot.zoom-attendance/1`

A task on the bot machine fetches the day's file every minute to `C:\ProgramData\Linglot\zoom-attendance\YYYY-MM-DD.json`
(one file per Vietnam day). The bot only reads it.

- **Atomic:** written to a `.tmp` file and renamed.
- **Fresh:** rewritten every minute from 70 minutes before each class to 40 minutes after, at most every 30 minutes
  otherwise; `generatedAt` changes on every write.
- **UTF-8 without BOM**, times ISO-8601 with `+07:00`.

```json
{
  "schema": "linglot.zoom-attendance/1",
  "generatedAt": "2026-12-18T20:06:12+07:00",
  "date": "2026-12-18",
  "classes": [
    {
      "sessionId": "B2.11-2026-12-18-2000",
      "classId": "B2.11",
      "scheduledStart": "2026-12-18T20:00:00+07:00",
      "startedAt": "2026-12-18T19:58:40+07:00",
      "endedAt": null,
      "status": "live",
      "expected": [{ "studentKey": "s-0142", "name": "Minh Anh" }, { "studentKey": "s-0177", "name": "Bảo Châu" }],
      "present": [{ "studentKey": "s-0142", "firstJoinedAt": "2026-12-18T19:59:05+07:00", "inMeeting": true }],
      "unmatched": [{ "displayName": "iPhone của Lan", "firstJoinedAt": "2026-12-18T20:01:30+07:00", "inMeeting": true }]
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `sessionId` | Stable for one session; used in the bot's idempotency keys |
| `classId` | Must match the bot's class codes; an unknown one is reported to the control room, never guessed |
| `status` | `scheduled`, `live`, `ended`, `cancelled` |
| `expected` | Who should attend; `studentKey` is stable within a session |
| `present` | Everyone from `expected` who joined at least once; `firstJoinedAt` never changes |
| `unmatched` | Participants not matched to a student; never named by the bot |

Absent = `expected` − `present`. No links, meeting ids, passcodes, phone numbers or e-mails in the file. Unknown fields are
ignored; a breaking change becomes `/2`.

## 3. What the bot does with it

- **First report** at `scheduledStart` + `reportAfterMinutes` if the class is `live`, once per session. Not `live` by
  + 20 minutes: one line to the control room only.
- **Joined later:** once per student. Leaving is not reported.
- **Stale file** (`generatedAt` older than 10 minutes in a class window, 45 outside), **missing, corrupt or unknown
  version:** nothing to staff, one warning alert.
- Real names exist only in runtime data; tests use invented names.

## 4. Settings (scope `zoom-attendance`)

| Setting | Default | Admin page |
|---|---|---|
| `dir` | `C:\ProgramData\Linglot\zoom-attendance` | read-only |
| `targetGroupId` | none (does nothing until set) | read-only |
| `reportAfterMinutes` | 7 | editable |
| `sayFullClass` | true | editable |
| `stillMissingAfterMinutes` | 0 (off) | editable |

## 5. Open

- One message for classes starting together, or one per class?
- Report a student who leaves early?
- On a server, the bot would read the same JSON over HTTPS with a shared secret instead of the local file.
