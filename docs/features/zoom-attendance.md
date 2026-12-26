# Điểm danh Zoom / Zoom attendance (zoom-attendance)

Công cụ Zoom của trung tâm (phần mềm riêng, không chung mã) soạn danh sách ai vào lớp, ai vắng, và gửi cho bot. Bot đăng nguyên văn vào nhóm nhân viên chung. Không model nào đọc hay sửa câu chữ.

Quy định: BS-1 §12.

## Khi nào chạy

Mỗi khi công cụ gửi tin.

## Lưu ý

- Có công tắc riêng: nút "bắt đầu" chung không bật tính năng này; "tạm dừng" chung đưa nó về "nháp".
- Chỉ "tự động" mới gửi thật. Tin nháp không được gửi lại khi bật.
- Nhóm nhân viên chung chỉ nhận tin này và tin người của trung tâm tự gửi ở trang **Zalo**; cần đúng một nhóm đang hoạt động và đã xác nhận.
- Tin quá `expiresAt` thì bỏ.
- Khóa: tạo trên bảng điều khiển (Cài đặt, Keys), chỉ hiện một lần; khóa mới làm khóa cũ hết hiệu lực.
- Đường này không qua đăng nhập; máy chủ cần một ngoại lệ, xem [cài máy chủ](../server.md).
- Không có cài đặt hay lệnh.

## Hợp đồng gửi tin

`POST /relay/staff-message` on the dashboard, with `Authorization: Bearer <STAFF_RELAY_KEY>` and a JSON body of at most 64 KiB. Unknown fields are rejected.

| Field | Type | Rule |
|---|---|---|
| `schema` | string | exactly `linglot.staff-message/1` |
| `id` | string | required, `^[A-Za-z0-9.:_-]{1,120}$`; one id per message, reused on retries |
| `kind` | string | `attendance` or `joined` |
| `classId` | string | optional, at most 40 characters; used in the log only |
| `createdAt`, `expiresAt` | string | ISO-8601 with offset; `expiresAt` is after `createdAt` by at most 2 hours |
| `text` | string | not blank, at most 1500 characters |

The sender must put no links, meeting ids or phone numbers in `text`; the bot does not check this.

Answers are always JSON. Success is `200 {"ok":true,"status":…}`:

| `status` | Meaning |
|---|---|
| `queued` | will be sent; dropped if still queued at `expiresAt` |
| `duplicate` | this `id` is already queued or sent (answered even if expired or switched off since) |
| `shadow` | the feature is not on "auto"; kept as a draft. The same `id` may be sent again later |
| `expired` | past `expiresAt`; nothing sent |

| Code | Cause | What the sender does |
|---|---|---|
| 200 | see above | done |
| 400, 405, 413 | bad JSON or field, not POST, too large | do not retry |
| 401 | wrong key | do not retry; tell a person |
| 503 | no key set, bot not running or moved, relay off, staff group unknown, Zalo not connected, message not taken | retry the same `id` |
| 429, other 5xx | from the way to the server | retry the same `id` |
| redirect or non-JSON | the setup in front of the dashboard is wrong | fix the setup |

Checks run in this order: method, key, size, body, lifetime, duplicate, expiry, running, switched off, staff group, Zalo connection.
