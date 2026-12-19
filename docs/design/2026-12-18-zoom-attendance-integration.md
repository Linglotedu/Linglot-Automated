# Zoom attendance in the staff group: design and handoff contract

Status: planned (Phase 4–5 in [the roadmap](../architecture.md#12-roadmap)); nothing is built on the Zalo side yet.
Decided by Tri on 18/12/2026. The writer side is the private repo `zoom-class-auto` (its `docs/LINGLOT.md`).
The two repos never import each other's code; they share only the file format below.

## 1. What it does

Tri posts attendance ("sĩ số") in the staff group by hand, copied from what `zoom-class-auto` tells him on Telegram.
A new pack feature `zoom-attendance` will do it:

- **First report**, 7 minutes after the scheduled start, one line per class in the staff's own tone:
  `B2.11 vắng <tên> ạ`, `B2.11 vắng <tên 1>, <tên 2> ạ`, or `B2.11 đủ ạ` (setting).
- **Joined later:** `<tên> vào rồi ạ`, once per student; joins within about a minute are combined.
- **Human facts only:** who is missing and who came. Never links, waiting rooms, retries or errors.

It is a staff-group feature: family quiet hours do not apply, send limits do. It starts in `shadow` like every feature,
then the test group, then `auto`. The target group is pinned by id in settings, never found by name.

## 2. Handoff contract `linglot.zoom-attendance/1`

`zoom-class-auto` (Google Apps Script) serves the day's file; a Windows task on the bot PC fetches it every minute to
`C:\ProgramData\Linglot\zoom-attendance\YYYY-MM-DD.json` (one file per Vietnam day). The bot only reads it.

- **Atomic:** written to `YYYY-MM-DD.json.<random>.tmp` and renamed; the reader opens only `YYYY-MM-DD.json`.
- **Fresh:** rewritten every minute from 70 minutes before each class to 40 minutes after; at most every 30 minutes
  otherwise. `generatedAt` changes on every write (heartbeat).
- **UTF-8 without BOM**, times ISO-8601 with `+07:00`. Readable by SYSTEM, so the bot service can read it.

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
| `sessionId` | Stable for one class session; the bot's idempotency keys use it |
| `classId` | The class code as the centre writes it; must match the bot's class codes (an unknown one is reported to the control room, never guessed) |
| `status` | `scheduled`, `live` (meeting start or first join), `ended` (meeting end or 30 min after the scheduled end), `cancelled` |
| `expected` | Who should attend; `studentKey` is a hash of class and roster name, stable within a session |
| `present` | Everyone from `expected` who joined at least once; `firstJoinedAt` never changes. Before start + 5 min it comes from automatic name matching, after that from the roster ticks with Tri's corrections |
| `unmatched` | Participants not matched to a student; the bot never names them |

Absent = `expected` − `present`, computed by the bot. No links, meeting ids, passcodes, phone numbers or e-mails in the
file. Unknown fields are ignored; a breaking change becomes `/2`, with both versions read during the switch.

## 3. What the bot does with it

- **First report** at `scheduledStart` + `reportAfterMinutes` (7: after the switch to roster ticks at + 5) if the class
  is `live`, once per session (key `zoom-attendance:first:<sessionId>`). One change of `present` around that time is
  expected and never corrected in the group. Not `live` by + 20 minutes: one line to the control room only.
- **Joined later:** once per student (key `zoom-attendance:joined:<sessionId>:<studentKey>`). Leaving is not
  reported (`inMeeting` can be wrong when a student renames themselves).
- **Stale file** (`generatedAt` older than 10 minutes inside a class window, 45 minutes outside): nothing to the staff
  group, one warning alert. The fetch task runs only while Tri is signed in to Windows, so this alert matters.
- **Missing, corrupt or unknown version:** nothing to staff, one warning alert per day.
- **Names** come from the file as written; real names exist only in runtime data, tests use invented names.

## 4. Settings (scope `zoom-attendance`)

| Setting | Default | Admin page |
|---|---|---|
| `dir` | `C:\ProgramData\Linglot\zoom-attendance` | read-only |
| `targetGroupId` | none (the feature does nothing until set) | read-only |
| `reportAfterMinutes` | 7 | editable |
| `sayFullClass` | true | editable |
| `stillMissingAfterMinutes` | 0 (off) | editable |

## 5. Open

- One combined message for classes starting at the same time, or one per class?
- Report a student who leaves early?
- Hosting: on a server the bot reads the same JSON from the Apps Script endpoint over HTTPS with a shared secret, and
  the PC fetch task goes away. Only the transport changes.
