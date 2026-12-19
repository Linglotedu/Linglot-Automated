# Bảng tiến độ nộp bài thứ 6 / Friday progress table (friday-progress)

## Mục đích

Tối thứ 6 Vinh thay trợ giảng đăng vào nhóm chính của lớp bảng tiến độ nộp bài tạm thời của tuần, để học sinh biết bài
nào còn thiếu và nộp bổ sung trước hạn cuối tối thứ 7. Bảng chỉ có dấu ✅ / ❌, không có điểm (điểm chỉ có trong thống kê
sáng thứ 2).

## Ai dùng

- **Học sinh và phụ huynh** trong nhóm chính của lớp: đọc bảng.
- **GV của lớp**: ở chế độ "cần duyệt", duyệt bảng trước khi đăng (tin nhắn riêng, mã `#A…`). Lớp chưa có GV trong hồ sơ
  lớp thì ban quản lý duyệt ở phòng điều khiển.
- **TA người, GV**: nếu tự đăng bảng trong nhóm chính thì Vinh không đăng nữa (xem "Người đã đăng trước").
- **Ban quản lý**: nhận cảnh báo khi lớp không có đúng một nhóm chính.

## Khi nào chạy

Mỗi phút Vinh xem việc đến giờ (việc `tick`). Mỗi lớp mỗi tuần một bảng, kể cả khi máy khởi động lại; quá giờ đóng thì bỏ,
không đăng muộn, và bản tin sáng ghi "bảng tiến độ nộp bài thứ 6" bị bỏ qua.

- **Thứ 6, 19:00** (`postAt`), còn đăng được đến **21:00** (`until`, trước giờ im lặng 21:30).
- Chỉ lớp đang hoạt động có kế hoạch tuần **đã đăng** và có ít nhất một bài đến hạn trước hết thứ 7. Chưa đăng kế hoạch thì
  không có bảng (gia đình chưa được báo bài nào, nên không ghi ❌ cho bài đó).
- **Cột**: các bài của kế hoạch tuần đến hạn trước hết thứ 7, chỉ các loại bài Vinh nhận được (cài đặt `kinds`, mặc định
  không có bài kiểm tra), bài đến hạn trước đứng trước. Hai bài cùng loại thì ghi tên bài.
- **Dấu**: ✅ Vinh đã nhận bài đó (ảnh, tệp đã xếp vào bài đó, hoặc có điểm của bài đó, kể cả điểm gõ tay); ❌ chưa nhận;
  "–" bạn đang tạm dừng nhắc (thầy cô tạm dừng, hoặc gia đình báo nghỉ) hoặc được gia hạn quá thứ 7; "?" bạn đã gửi ảnh
  của tuần mà Vinh chưa xếp được vào bài nào (Vinh không chắc bạn thiếu gì nên không ghi ❌).
- **Thứ tự**: các bạn đã nộp đủ (toàn ✅) đứng đầu, sau đó các bạn khác; trong mỗi phần theo thứ tự danh sách lớp.
- **Người đã đăng trước:** từ 12:00 thứ 6 (`byPersonFrom`) đến giờ đóng, một người trong ban của lớp (TA, GV, ban quản lý)
  viết trong nhóm chính một tin có từ 3 dấu ✅ / ❌ (✔ ✓ ☑ ✗ ✘ ✖ ❎ cũng tính) trở lên, hoặc có chữ "tiến độ", "thống kê tạm
  thời", "progress" (có dấu hay không dấu) → Vinh ghi "người đăng" (ai, lúc nào), không đăng nữa, không ghi sự việc nào. Bảng
  đang chờ GV duyệt mà người đã đăng thì lúc duyệt Vinh cũng không đăng.

## Theo quy định nào

- Quy trình trợ giảng 4; Điều 14.1: thứ Sáu TA gửi thống kê tạm thời tiến trình làm bài lên nhóm chính để HS biết bài còn
  thiếu và bổ sung kịp thời.
- Thiết kế `docs/design/2026-12-18-feature-architecture.md` §4.4 (không có điểm; chỉ bài đến hạn trước hết thứ 7; chỉ loại
  bài bot nhận được; bạn nộp đủ đứng đầu), §1.2 (lớp có TA người: không đăng trùng); kịch bản
  `docs/design/2026-12-20-vinh-scenarios.md` §3 (bạn tạm dừng ghi "–"), §4 ("Em đăng bảng thứ 6 rồi nhé").

## Lệnh

Không có. Bảng do việc theo giờ đăng; thầy cô không cần gõ gì.

## Tin nhắn mẫu

Bảng trong nhóm chính (`table`, theo `language.family`, mặc định tiếng Việt):

- vi:
  ```
  Tiến độ nộp bài lớp B2.2, tuần 21/12–27/12:
  1. Lê An: K12 ✅ · Workbook ✅
  2. Phạm Minh Hiền: K12 ❌ · Workbook ❌
  3. Trần Thu Hà: K12 – · Workbook –
  ✅ đã nộp · ❌ chưa nộp · – tạm nghỉ hoặc được gia hạn
  Bạn nào còn ❌ thì nộp bổ sung trước hạn cuối tối thứ 7 nhé.
  ```
  Dòng chú thích chỉ có "– …" khi bảng có dấu "–", và thêm "· ? bài đã gửi, đang kiểm tra" khi bảng có dấu "?".
- en: `Homework progress for class B2.2, week 21/12–27/12:` / the same lines / `✅ handed in · ❌ not yet · – paused or
  extended` (`· ? work sent, being checked`) / `If you still have a ❌, please hand it in before the final deadline on
  Saturday evening.`

Câu hỏi duyệt cho GV (theo `language.staff`): "Đăng bảng tiến độ nộp bài tuần này (không có điểm) vào nhóm chính lớp B2.2?"
rồi bảng như trên / "Post this week's homework progress table (no scores) in B2.2's main group?" and the table.

## Duyệt

- Ở chế độ "cần duyệt": GV của lớp nhận câu hỏi duyệt qua tin nhắn riêng lúc 19:00, trả lời "ok" / "đúng" (mã `#A…`).
  Lúc duyệt Vinh đọc lại dấu của đúng các bạn và các bài GV đã thấy: bài nhận được trong lúc chờ thành ✅. Duyệt sau 21:00
  thì không đăng (quá giờ). Lớp chưa có GV trong hồ sơ: ban quản lý duyệt ở phòng điều khiển.
- Nháp: không hỏi ai.

## Chế độ

Bắt đầu ở "nháp" (shadow): bảng chỉ là bản nháp trên Bảng điều khiển, không gì tới nhóm, không hỏi GV, không cảnh báo.
"Cần duyệt" (confirm): như phần Duyệt. **Mức cao nhất là "cần duyệt" (`maxMode: confirm`)** cho đến khi ban quản lý trả
lời F-13 và bảng chạy đúng bốn tuần liền; chưa bật được "tự động".

## Có thể sai ở đâu

- Lớp không có đúng một nhóm chính: không đăng gì, bước ghi "thất bại", ban quản lý nhận một cảnh báo mỗi lớp mỗi ngày
  (không cảnh báo ở chế độ nháp).
- TA đăng bảng bằng ảnh chụp: Vinh không đọc ảnh nên vẫn đăng bảng của mình (TA nên gửi kèm một dòng chữ "tiến độ").
- Ảnh bài chưa xếp được vào bài nào: bạn đó có "?" thay cho ❌ đến khi ảnh được xếp.
- Bài nộp sau 19:00 không làm thay đổi bảng đã đăng (bảng là tạm thời; thống kê thứ 2 mới là chính thức).
- Máy tắt qua 21:00: bảng tuần đó bỏ, bản tin sáng ghi lại.

## Tắt

Đặt chế độ của "friday-progress" về "tắt" ở mục Tính năng của Bảng điều khiển. Không còn bảng thứ 6; dữ liệu bài nộp không
đổi.

## Cài đặt

Phạm vi `friday-progress` (ghi đè được theo lớp; mặc định trong `packs/linglot/config/defaults.yaml`):

| Khóa | Mặc định | Ý nghĩa | Sửa trên trang |
|---|---|---|---|
| `postAt.weekday`, `postAt.at` | 5 (thứ 6), 19:00 | Thứ và giờ đăng bảng | có |
| `until` | 21:00 | Sau giờ này không đăng nữa | có |
| `byPersonFrom` | 12:00 | Từ giờ này của ngày đăng, bảng người trong ban lớp tự đăng tính là đã làm | không (Tri) |
| `kinds.<loại>` | mọi loại bật, trừ `test` | Loại bài có cột trong bảng (workbook, k12, shadowing, summary, notebook, supplementary, test) | có |
