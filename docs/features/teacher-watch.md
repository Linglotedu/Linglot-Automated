# Theo dõi việc của giáo viên / Teacher checks (teacher-watch)

## Mục đích

Bot xem giáo viên (GV) đã làm các bước của mình quanh mỗi buổi học chưa, nhắc riêng GV khi còn kịp, báo ban quản lý
(BQL) khi đã sát giờ, và ghi lại việc làm muộn để BQL xem (chỉ ghi sự việc, không ghi số tiền; BQL quyết định).

Phần đã có: **link Zoom** (Quy trình giáo viên, bước 1). Phần sau (báo cáo buổi học, workbook, kiểm tra bảng tính lớp)
sẽ thêm vào tính năng này.

## Ai dùng

- GV của lớp: nhận tin nhắn riêng khi gần giờ học mà chưa có link Zoom trong nhóm chính.
- BQL và quản trị viên: nhận cảnh báo (Telegram, e-mail, tin buổi sáng) khi 5 phút trước giờ học vẫn chưa có link, và
  xem các việc làm muộn.
- Không ai phải gõ lệnh: tính năng tự chạy.

## Khi nào chạy

- **Mỗi khi có tin nhắn trong nhóm chính của một lớp** (nhóm 1-1 với lớp 1-1): nếu tin có link Zoom (zoom.us), người gửi
  là nhân viên của lớp (GV, TA của lớp, hoặc BQL, quản trị, nhân viên, chuyên môn) và hôm đó lớp có buổi học chưa kết
  thúc, bot ghi "đã có link" cho buổi đầu tiên trong ngày chưa có link. Link do phụ huynh hay học sinh gửi không tính.
- **Mỗi phút**, với mỗi buổi học hôm nay (buổi đã hủy hoặc đã đổi giờ không còn trong danh sách):
  - **15 phút trước giờ học** (cài đặt `linkNudgeBeforeMin`): chưa có link → nhắn riêng GV một lần. Bot tắt lúc đó thì
    còn nhắn bù tới mốc 5 phút trước giờ học; quá mốc đó thì bỏ, không nhắn muộn.
  - **5 phút trước giờ học** (cài đặt `linkAlertBeforeMin`): vẫn chưa có link → cảnh báo BQL một lần. Còn làm bù tới 30
    phút sau giờ bắt đầu; quá nữa thì bỏ.
- Mỗi bước chỉ chạy một lần, kể cả khi bot khởi động lại giữa chừng. Buổi bị hủy trước giờ nhắc thì không có tin nào;
  buổi đổi sang giờ khác thì bot theo dõi giờ mới, giờ cũ không còn nhắc hay cảnh báo nữa.
- **Link gửi sau mốc 5 phút trước giờ học**: bot ghi một sự việc cho GV của lớp "Điều 22: Gửi link Zoom muộn; Quy trình
  giáo viên 1", kèm giờ gửi và người gửi. Ghi một lần cho mỗi buổi.

## Theo quy định nào

- Quy trình giáo viên, bước 1: "Gửi link zoom trước 5 phút" (`docs/reference/quy-che-chuyen-mon-linglot.md`).
- Điều 22: "Gửi link Zoom muộn (sau mốc trước giờ học 5 phút)", lỗi của GV. Bot chỉ ghi sự việc, không ghi số tiền.
- Thiết kế tính năng §3.5 và §1.7 (`docs/design/2026-12-18-feature-architecture.md`).
- Gửi link cố định của lớp thay GV: chờ cô Hà trả lời F-8; trong lúc chờ, cài đặt này tắt và chỉ Tri đổi được.

## Lệnh

Không có.

## Tin nhắn mẫu

Mẫu nằm trong `packs/linglot/templates/teacher-watch/vi/` và `.../en/`. Ví dụ (tên lớp bịa):

- Nhắn riêng GV lúc 15 phút trước giờ học (`watch-link-nudge`), theo cài đặt `language.staff` (mặc định tiếng Việt, một
  dòng trống, rồi tiếng Anh):
  ```
  Lớp B2.2 học lúc 18:00 hôm nay (21/12) mà Linglot chưa thấy link Zoom trong nhóm chính của lớp. Thầy/cô gửi link Zoom vào nhóm giúp Linglot nhé.
  ```
  ```
  Class B2.2 has its lesson at 18:00 today (21/12) and Linglot has not seen a Zoom link in the class's main group yet. Please post the Zoom link in the group.
  ```
- Cảnh báo BQL lúc 5 phút trước giờ học (khóa `link-missing:<mã buổi>`):
  - Tiêu đề: "Lớp B2.2 chưa có link Zoom (18:00)" / "Class B2.2 has no Zoom link (18:00)".
  - Nội dung: "Buổi học 18:00 hôm nay (21/12) của lớp B2.2 còn 5 phút nữa bắt đầu mà Linglot chưa thấy link Zoom nào
    trong nhóm chính của lớp. Hãy nhắc GV gửi link ngay, hoặc tự gửi link vào nhóm chính của lớp." / "Class B2.2's
    lesson at 18:00 today (21/12) starts in 5 minutes and Linglot has not seen a Zoom link in the class's main group.
    Ask the GV to post the link now, or post it in the class's main group yourself."
  - Lớp không có nhóm chính, hoặc có hai nhóm chính: cảnh báo thêm lý do và cách sửa (ví dụ "Lớp B2.2 có 2 nhóm chính
    (…), nên bot không gửi gì vào nhóm của lớp này. Hãy xác nhận nhóm nào là nhóm chính trên bảng điều khiển; …").
- Link cố định của lớp vào nhóm chính (`watch-link-fixed`, chỉ khi `postFixedLinkAtT5` bật và lớp có link Zoom), theo
  `language.family` (tiếng Việt):
  ```
  Link Zoom buổi học lớp B2.2 lúc 18:00 hôm nay: https://zoom.us/j/1112223334
  ```
  ```
  Zoom link for class B2.2's lesson at 18:00 today: https://zoom.us/j/1112223334
  ```
  Khi đó cảnh báo BQL nói "Linglot đã gửi link cố định của lớp vào nhóm chính. Nếu GV dùng link khác, hãy nhắc GV gửi
  link đó vào nhóm." / "Linglot posted the class's fixed link to the main group. If the GV uses another link, ask the
  GV to post it in the group.", và bot ghi sự việc cho GV với ghi chú "bot đã làm thay".

## Duyệt

Không có. Tin nhắn riêng và cảnh báo là việc theo dõi; tin vào nhóm chính chỉ có khi Tri bật `postFixedLinkAtT5`.

## Chế độ

- **Nháp (shadow, mặc định):** tin nhắn riêng cho GV và link cố định chỉ thành bản nháp (xem ở Bảng điều khiển); không
  cảnh báo BQL (cảnh báo đi tới Telegram và e-mail). Bot vẫn ghi "đã có link" và các sự việc gửi link muộn, đánh dấu
  "(nháp)", để so với thực tế trong tuần chạy thử.
- **Cần duyệt (confirm) và Tự động (auto):** như nhau: nhắn GV, cảnh báo BQL, ghi sự việc (không đánh dấu nháp).
- **Tắt:** không làm gì.

## Có thể sai ở đâu

- **GV gửi link vào nhóm khác** (nhóm riêng, nhóm GV): không tính; bot chỉ đọc nhóm chính của lớp.
- **Lớp có hai nhóm chính:** link gửi ở nhóm nào cũng tính; bot không gửi gì vào nhóm nào và cảnh báo nói rõ lý do.
- **Lớp chưa có GV:** không nhắn ai lúc 15 phút trước giờ học; cảnh báo BQL vẫn có.
- **Cùng lớp có hai buổi trong một ngày:** link tính cho buổi chưa kết thúc sớm nhất chưa có link.
- **Bot tắt qua mốc nhắc:** bước đó bị bỏ, không nhắn muộn.
- **Buổi học ngay sau nửa đêm:** mốc 15 phút trước rơi vào hôm trước nên chưa được nhắc.

## Tắt

Đặt chế độ của "teacher-watch" về "tắt" ở mục Tính năng của Bảng điều khiển. Khi tắt, bot không nhắn GV, không cảnh
báo và không ghi link hay sự việc mới; những gì đã ghi vẫn giữ.

## Cài đặt

Phạm vi `teacher-watch` (mặc định trong `packs/linglot/config/defaults.yaml`; mỗi giá trị đặt riêng được cho từng lớp):

- `linkNudgeBeforeMin` 15: số phút trước giờ học nhắn riêng GV.
- `linkAlertBeforeMin` 5: số phút trước giờ học cảnh báo BQL; link gửi sau mốc này là muộn.
- `postFixedLinkAtT5` tắt: gửi link Zoom cố định của lớp vào nhóm chính lúc cảnh báo. Chỉ xem (chỉ Tri đổi được) cho
  tới khi cô Hà trả lời F-8.
- `reportNudgeAfterMin` 120, `reportLateAfterMin` 180, `sheetCheckAt` "08:00": dùng cho báo cáo buổi học và bảng tính
  lớp (phần sau của tính năng).

Các giá trị có nhãn hiện ở Bảng điều khiển, mục Cài đặt, "Sửa cài đặt".
