# Zoom attendance in the staff group: the relay contract

Status: built (`zoom-attendance`), starts in drafts. The writer is a separate private tool (`zoom-class-auto`); the two repos never
import each other's code and share only this contract. The Zoom tool decides who is absent, when to report and in which words.
The bot decides the group, sends each message once and drops a late one. Nothing is reworded and no model reads it.

## 1. Request `linglot.staff-message/1`

`POST https://<dashboard address>/relay/staff-message` with `Content-Type: application/json; charset=utf-8` and
`Authorization: Bearer <key>`. The key (`STAFF_RELAY_KEY`) is made on the dashboard, Settings, Keys, and shown once.

```json
{
  "schema": "linglot.staff-message/1",
  "id": "B2.11-2026-12-18-2000:attendance",
  "kind": "attendance",
  "classId": "B2.11",
  "createdAt": "2026-12-18T20:07:00+07:00",
  "expiresAt": "2026-12-18T20:37:00+07:00",
  "text": "B2.11 vắng Minh Anh ạ"
}
```

| Field | Rule |
|---|---|
| `id` | 1 to 120 letters, digits and `. : _ -`; the same id is posted once, whatever its text |
| `kind` | `attendance` (first report) or `joined` ("… vào rồi ạ") |
| `classId` | optional, only written to the log; an unknown class is fine |
| `createdAt`, `expiresAt` | ISO-8601 with an offset; at most 2 hours apart; past `expiresAt` nothing is posted |
| `text` | 1 to 1500 characters, plain, posted exactly as given; no links, meeting ids or phone numbers |

## 2. Answers

Always JSON from the bot; anything else (a redirect, a web page) comes from the way there and is a setup fault.

| Status | Body | The sender |
|---|---|---|
| 200 | `{"ok":true,"status":"queued"}`, or `duplicate`, `shadow` (kept as a draft), `expired` | done |
| 400, 405, 413 | `{"ok":false,"error":"…"}` | does not retry: the message is wrong |
| 401 | wrong key | does not retry: tells Tri |
| 429, 5xx | off, no key, no staff group known, Zalo signed out, or the server is away | retries with the same id |

## 3. The way there

The dashboard is behind a sign-in at the edge (docs/server.md), so exactly this one path needs an exception there; the key guards it.
