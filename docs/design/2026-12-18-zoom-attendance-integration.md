# Zoom attendance in the staff group: design and handoff contract

Status: planned, after Phase 0. Decided by Tri on 18/12/2026.
Related: `2026-12-18-feature-architecture.md` (pack features), the org `linglotedu` (repos `Linglot-Automated` and the private `zoom-class-auto`).

## 1. What Tri wants

Tri posts attendance ("sĩ số") in the staff group **GV LINGLOT ONLINE** by hand today. He copies from what `zoom-class-auto` already tells him on Telegram. The bot should do this for him:

- **First report:** a few minutes after each class starts (default: 7 minutes after the scheduled start, see §6). One short line per class, in the tone staff already use:
  - `B2.11 vắng <tên> ạ`, or `B2.11 vắng <tên 1>, <tên 2> ạ`.
  - When everyone is there: `B2.11 đủ ạ` (setting: send it, or stay silent).
- **Follow-up:** when a missing student joins later: `<tên> vào rồi ạ`.
  - Optional: one line after N minutes if someone is still missing (setting, default off).
- **Human facts only:** who is missing and who came in. Never anything technical, such as how someone was admitted, waiting rooms, links, the Telegram bot's own actions, retries or errors.

## 2. Where it lives

- **In the Zalo bot:** a new Linglot pack feature `zoom-attendance` (`packs/linglot/features/zoom-attendance/`), following the add-a-feature recipe in AGENTS.md. The core does not change.
- **Audience:** a staff group, so family quiet hours do not apply. The outbox send limits still do, and so does the staff allow-list.
- **Rollout, as for every feature:** `shadow` first (drafts only, shown to Tri), then the test group only, then `auto` in GV LINGLOT ONLINE.
- **Target group:** pinned by group ID in settings (read-only on the admin page), never found by name.
- **The two repos never import each other's code.** They share only the file format in section 3.

## 3. Handoff contract: `linglot.zoom-attendance/1`

`zoom-class-auto` writes a JSON file. The Zalo bot only reads it.

### 3.1 Where

- One file per Vietnam calendar day: `<dir>/YYYY-MM-DD.json`.
- `<dir>` is configured on both sides. The default is `C:\ProgramData\Linglot\zoom-attendance\` on the PC that runs both bots.
- The Zalo bot runs as a Windows service (LocalSystem), so it can read that folder. `zoom-class-auto` must be able to write there.
- If the two bots ever run on different machines, the same JSON can be served over HTTP instead. That is a later decision; the content stays the same.

### 3.2 How it is written

- **Atomic:** write `YYYY-MM-DD.json.tmp`, then rename over `YYYY-MM-DD.json`. The reader must never see a half-written file.
- **Freshness:** rewrite the whole file within about 1 minute of any change (a class starts, someone joins or leaves, a class ends).
- **Heartbeat:** rewrite it at least every 5 minutes during class hours, even with no change, so the reader can tell the Zoom bot is alive. Only `generatedAt` changes.
- **UTF-8 without BOM.** All times are ISO-8601 with offset `+07:00`.

### 3.3 Shape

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
      "expected": [
        { "studentKey": "s-0142", "name": "Minh Anh" },
        { "studentKey": "s-0177", "name": "Bảo Châu" }
      ],
      "present": [
        { "studentKey": "s-0142", "firstJoinedAt": "2026-12-18T19:59:05+07:00", "inMeeting": true }
      ],
      "unmatched": [
        { "displayName": "iPhone của Lan", "firstJoinedAt": "2026-12-18T20:01:30+07:00", "inMeeting": true }
      ]
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `sessionId` | Stable for one class session on one day. The same class at another time or on another day gets a new id. The Zalo bot uses it to avoid repeating a report. |
| `classId` | The class code exactly as the center writes it (`B2.11`, `IE9`, …). It must match the class codes in the Zalo bot. |
| `status` | One of `scheduled`, `live`, `ended`, `cancelled`. |
| `expected` | The students who should attend. `studentKey` is stable over time (the same child always has the same key). `name` is the name staff use in messages. |
| `present` | Everyone from `expected` who has joined at least once. `firstJoinedAt` never changes once set. `inMeeting` is whether they are in the meeting right now. |
| `unmatched` | Participants the Zoom bot could not match to an expected student. The Zalo bot does not name them; at most it mentions "có N người chưa rõ tên". |

Rules:
- **Absent** means `expected` minus `present`. The Zalo bot works this out itself; the file does not list it separately.
- Do **not** put Zoom links, meeting IDs, passcodes, tokens, phone numbers or e-mail addresses in the file. The Zalo bot does not need them.
- Unknown extra fields are ignored. A breaking change becomes `linglot.zoom-attendance/2`, and both sides support the old version during the switch.

## 4. What the Zalo bot does with it

- **First report:** at `scheduledStart` + 7 minutes (setting `zoom-attendance.reportAfterMinutes`; see §6 for why not 5), if the class is `live`.
  - It sends one line per class, as in section 1. It is sent once per `sessionId` (idempotency key `zoom-attendance:first:<sessionId>`).
  - If the class is not `live` yet at that time, it waits, up to `scheduledStart` + 20 minutes. Then it sends one line to the control room only ("B2.11 chưa thấy mở lớp trên Zoom"), never to the staff group.
- **Joined later:** for each student absent in the first report who appears in `present`, it sends `<tên> vào rồi ạ` once (key `zoom-attendance:joined:<sessionId>:<studentKey>`).
  - Several joins within about 1 minute are combined into one line: `<tên 1>, <tên 2> vào rồi ạ`.
- **Stale data:** if `generatedAt` is older than 10 minutes during class hours, the Zalo bot sends nothing to the staff group and raises a warning alert ("Zoom bot không cập nhật sĩ số"). It never reports from stale data.
- **Corrupt, missing or unknown-version file:** nothing is sent to staff, and one warning alert is raised per day.
- **Names:** the `name` from the file, as written. Real names exist only in runtime data, never in this repository: tests use invented names.

## 5. Settings (pack scope `zoom-attendance`)

| Setting | Default | Admin page |
|---|---|---|
| `dir` | `C:\ProgramData\Linglot\zoom-attendance` | read-only (Tri) |
| `targetGroupId` | none (feature does nothing until set) | read-only (Tri) |
| `reportAfterMinutes` | 7 (after zoom-class-auto switches to roster ticks at +5) | editable |
| `sayFullClass` | true (`B2.11 đủ ạ`) | editable |
| `stillMissingAfterMinutes` | 0 (off) | editable |

## 6. As built on the zoom-class-auto side (18/12/2026)

`zoom-class-auto` writes the file live, in the format above with no changes. Its side is documented in `docs/LINGLOT.md` in that repo. What the Zalo feature must take into account:

- **Where it comes from.** zoom-class-auto runs in Google Apps Script (cloud). The script `tools/attendance-sync.ps1`, run as the Windows task "Linglot zoom attendance sync" on the same PC as the Zalo bot, fetches the day's file every minute and writes it to `C:\ProgramData\Linglot\zoom-attendance\YYYY-MM-DD.json`.
  - That task runs only while Tri is signed in to Windows. If he is not, the file goes stale, and the stale-data alert must fire. Moving the sync to a service is a follow-up.
- **Access.** The folder is readable by SYSTEM, Administrators and Tri's account. The bot service (LocalSystem) can read it.
- **Temporary files.** The writer uses random temp names, `YYYY-MM-DD.json.<random>.tmp`, then renames. The reader opens only `YYYY-MM-DD.json` and ignores every `*.tmp`.
- **Freshness.** The file is rewritten every minute from 70 minutes before each class until 40 minutes after it. Outside those windows it is rewritten every 30 minutes at most. So the "older than 10 minutes" stale rule applies only inside class windows. Outside them, allow 45 minutes.
- **Timing of the first report.** Before start + 5 minutes, `present` comes from automatic name matching and can contain guesses. At start + 5 minutes it switches to the roster ticks, which include Tri's Telegram corrections. The default `reportAfterMinutes` therefore becomes **7**, so the bot reads after that switch. The bot must also accept one change of `present` around that time without sending a correction.
- **`classId`.** These are the names on zoom-class-auto's Classes tab (today B2.11, B2.2, B1.9, B2.10, B1.5). Before going live, check that they match the class codes in the Zalo bot's directory. An unknown `classId` is reported to the control room, never guessed.
- **`studentKey`.** A hash of class plus roster name. It is stable across days and restarts. The same child in two classes has two keys, and a renamed child gets a new key. The bot keys only within one `sessionId`, so this is fine.
- **`status`.**
  - `live` comes from Zoom's meeting start, or from the first join.
  - `ended` comes from the Zoom meeting end, or 30 minutes after the scheduled end.
  - `cancelled` means nobody came, or another class took the slot.
  - Two classes booked in the same slot both stay `scheduled` until start + 5 minutes.
- **`inMeeting`.** It can be wrong when a student renames themselves in Zoom, because Zoom sends no event for it. The feature reports joins and absences, not leaving, so this is acceptable.
- **`unmatched`.** Leaves out names Tri marked "ignore" and video-only learners.

## 7. Open questions (for later)

- Does the staff group want one combined message for all classes that start at the same time, or one per class?
- Should a student who leaves early be reported?
- ~~Where does `zoom-class-auto` run?~~ Answered in §6: Apps Script in the cloud, synced to a file on the bot PC.
- Hosting (Tri, 18/12/2026: "later all these should be hosted online"). If the Zalo bot moves to a host, it should read the same `linglot.zoom-attendance/1` JSON straight from the Apps Script web endpoint over HTTPS, with a shared secret, and the PC sync task goes away. The content of the contract stays the same; only the transport changes.
