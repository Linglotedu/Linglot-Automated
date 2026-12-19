# Nhắc hạn nộp bài và buổi học / Homework and lesson reminders (reminders)

## Mục đích

Bot thay trợ giảng (TA) nhắc học sinh trong nhóm chính của lớp: chiều thứ 7 nhắc hạn cuối nộp bài của tuần (kèm các bài
kế hoạch tuần đã yêu cầu), và với lớp mới (khoảng 4 tuần đầu) nhắc lịch học: tối hôm trước và 1 tiếng trước giờ học.
Bot không nhắc khi đã có người trong ban của lớp tự nhắc, không nhắc muộn, và không nhắc buổi học đã hủy hay đổi giờ.

## Ai dùng

- Học sinh và phụ huynh trong nhóm chính của lớp: nhận tin nhắc.
- BQL: ở chế độ "cần duyệt" được hỏi ở phòng điều khiển trước mỗi tin nhắc; nhận cảnh báo khi lớp không có đúng một nhóm
  chính.
- GV, TA: không phải làm gì; nếu tự nhắc trong nhóm chính (xem "Người đã nhắc trước") thì Linglot không nhắc lại.

## Khi nào chạy

Mỗi phút bot xem các việc đến giờ. Mỗi việc chạy một lần cho mỗi lớp và mỗi tuần (hoặc mỗi buổi học), kể cả khi bot khởi
động lại giữa chừng; việc đã quá giờ đóng thì bỏ, không làm muộn, và được ghi "bỏ qua" để bản tin sáng nêu tên.

- **Thứ 7, 17:00** (`deadlineAt`), còn nhắc được đến **20:00** (`deadlineUntil`): mỗi lớp đang hoạt động có buổi học trong
  tuần đó một tin vào nhóm chính: hạn cuối nộp bài tối nay. Nếu kế hoạch tuần đã được đăng (tuần ở trạng thái "đã
  đăng") thì tin kê các bài kế hoạch đã yêu cầu kèm hạn từng bài (K12, Workbook, Shadowing, Tóm tắt, Vở ghi, bài bổ
  trợ); nếu chưa có kế hoạch đã đăng (hoặc người đã tự đăng kế hoạch) thì chỉ có dòng nhắc hạn cuối.
- **Lớp mới** (buổi học cách ngày bắt đầu lớp dưới `newClassWeeks` × 7 = 28 ngày; lớp không có ngày bắt đầu thì không bị
  coi là lớp mới): **20:00 tối trước buổi học** (`dayBeforeAt`, còn nhắc được đến 21:00, `dayBeforeUntil`) nhắc ngày mai
  có học lúc mấy giờ; **60 phút trước giờ học** (`soonBeforeMin`, còn nhắc được đến giờ học) nhắc buổi học sắp bắt đầu.
  Từ tuần thứ 5 của lớp trở đi bot tự dừng.
- Buổi học đã hủy hay đã đổi sang giờ khác (buổi cũ thành "thay thế") không được nhắc theo giờ cũ; buổi mới được nhắc theo
  giờ mới, trừ bước đã quá giờ khi buổi đó được thêm vào lịch (bước đó không bao giờ đến hạn với buổi này).
- **Người đã nhắc trước:** một người trong ban của lớp (GV, TA, BQL…) viết trong nhóm chính (có dấu hay không dấu, kiểu
  Unicode nào cũng được):
  - từ 12:00 thứ 7, có "hạn cuối", "nộp bài" hoặc "deadline" → bot không nhắc hạn cuối;
  - từ 12:00 hôm trước buổi học, có giờ học ("20h", "20:00", "20 giờ") và "mai" / "tomorrow" → bot không nhắc tối hôm trước;
  - từ 12:00 hôm trước, có giờ học và "1 tiếng" / "hour" → bot không nhắc trước 1 tiếng.
  Bot ghi "người nhắc" (ai, lúc nào) và không ghi sự việc nào, vì đây không phải lỗi. Tin của phụ huynh hay học sinh không
  tính.

## Theo quy định nào

- Điều 14.2 và Quy trình trợ giảng 5: thứ 7 TA nhắc học sinh hạn cuối nộp bài.
- Quy trình giáo viên 5: nhắc lịch học với các lớp mới khoảng 4 tuần đầu.
- Thiết kế tính năng §3.4 (`docs/archive/2026-12-18-feature-architecture.md`).

## Lệnh

Không có. Tính năng tự chạy. Cài đặt đổi ở Bảng điều khiển.

## Tin nhắn mẫu

Gửi vào nhóm chính của lớp theo `language.family` (tiếng Việt). Mẫu nằm trong `packs/linglot/templates/reminders/vi/` và
`.../en/` (tiếng Anh dùng cùng biến). Ví dụ (tên lớp bịa):

- Hạn cuối nộp bài, `reminder-deadline` (lớp có kế hoạch đã đăng):
  ```
  Nhắc các con: tối nay (thứ 7) là hạn cuối nộp bài tuần này của lớp B2.2.
  Các bài của tuần:
  - K12 buổi 12 (21/12) (hạn 24/12 23:59)
  - Workbook buổi 12 (21/12) (hạn 25/12 23:59)
  Bài nào còn thiếu thì các con nộp bổ sung trước hạn nhé.
  ```
  ```
  Reminder: tonight (Saturday) is the last day to hand in this week's homework for class B2.2.
  This week's work:
  - K12 buổi 12 (21/12) (due 24/12 23:59)
  - Workbook buổi 12 (21/12) (due 25/12 23:59)
  If anything is missing, please hand it in before the deadline.
  ```
  Lớp chưa có kế hoạch đã đăng chỉ nhận dòng đầu và dòng cuối.
- Tối hôm trước, `reminder-session-tomorrow`: "Nhắc lớp B1.9: ngày mai (23/12) lớp học lúc 18:00. Các con nhớ vào lớp đúng
  giờ nhé." / "Reminder for class B1.9: there is a lesson tomorrow (23/12) at 18:00. Please join on time."
- 1 tiếng trước, `reminder-session-soon`: "Lớp B1.9 học lúc 18:00 hôm nay, còn khoảng 60 phút nữa. Các con chuẩn bị và vào
  lớp đúng giờ nhé." / "Class B1.9 has its lesson at 18:00 today, in about 60 minutes. Please get ready and join on time."
- Cảnh báo BQL (một cảnh báo mỗi lớp mỗi ngày): "Lớp B1.7 không có đúng một nhóm chính nên Linglot không nhắc được" /
  "Class B1.7 has no single main group, so Linglot cannot remind it", kèm lý do và việc cần làm.

## Duyệt

Ba việc `reminder.deadline`, `reminder.sessionTomorrow` và `reminder.sessionSoon` chỉ do bot tự mở (mỗi phút). Ở chế độ
"cần duyệt" BQL được hỏi ở phòng điều khiển trước mỗi tin ("Linglot sắp đăng vào nhóm chính của lớp B2.2: … Trả lời "ok"
để Linglot đăng"); trả lời "ok" sau giờ đóng của tin đó thì không đăng gì, và người đã tự nhắc xong thì "ok" cũng không
đăng thêm. Ở chế độ tự động không hỏi.

## Chế độ

- **Nháp (shadow, mặc định):** bot chỉ lưu bản nháp các tin nhắc (xem ở Bảng điều khiển); không gửi vào nhóm nào, không hỏi
  BQL, không cảnh báo.
- **Cần duyệt (confirm):** BQL được hỏi từng tin như trên.
- **Tự động (auto):** bot đăng đúng giờ, không hỏi. Chỉ bật khi cô Hà đồng ý (Điều 14.2 giao việc này cho trợ giảng).
- **Tắt:** không làm gì.

## Có thể sai ở đâu

- **Lớp có hai nhóm chính, hoặc không có nhóm chính** (kể cả nhóm đã ngừng hoạt động): bot không đăng gì vào nhóm nào của lớp
  đó (cả bản nháp); một cảnh báo mỗi ngày ghi tên lớp và cách xử lý: xác nhận nhóm chính trên Bảng điều khiển.
- **Bot tắt qua giờ đóng** (16:50–20:10 chiều thứ 7, hoặc suốt buổi tối trước buổi học): tin bị bỏ, không đăng muộn, và ghi
  "bỏ qua" (bản tin sáng nêu tên việc đã bỏ).
- **Người đăng cùng lúc:** nếu một người trong ban đăng nhắc sau khi bot đã gửi thì có hai tin (bot chỉ biết người đăng
  trước); sau khi bot đã mở hỏi BQL mà người mới đăng thì tin đã duyệt không còn được đăng.
- **Lớp chưa có ngày bắt đầu** (`startDate`): không phải lớp mới, nên không nhắc lịch học (vẫn nhắc hạn cuối thứ 7).
- **Lớp không có buổi học trong tuần** (nghỉ lễ): không nhắc hạn cuối trừ khi kế hoạch của tuần đã được đăng.
- Bot chỉ bỏ qua một tin nhắc đã quá giờ được ghi nhận trong 36 giờ gần nhất; bot tắt lâu hơn thì không ghi "bỏ qua" cho tuần đó.

## Tắt

Đặt chế độ của "reminders" về "tắt" ở mục Tính năng của Bảng điều khiển. Các việc đã ghi vẫn giữ.

## Cài đặt

Phạm vi `reminders` (mặc định trong `packs/linglot/config/defaults.yaml`; đặt riêng được cho từng lớp):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `deadlineAt` | thứ 7 (6), 17:00 | Thứ và giờ nhắc hạn cuối nộp bài (Điều 14.2; Quy trình trợ giảng 5) |
| `deadlineUntil` | 20:00 | Sau giờ này (cùng ngày) không nhắc hạn cuối nữa |
| `newClassWeeks` | 4 | Số tuần kể từ ngày bắt đầu lớp được nhắc lịch học (Quy trình giáo viên 5) |
| `dayBeforeAt` | 20:00 | Giờ nhắc tối hôm trước buổi học |
| `dayBeforeUntil` | 21:00 | Sau giờ này không nhắc tối hôm trước nữa |
| `soonBeforeMin` | 60 | Số phút trước giờ học nhắc buổi học sắp bắt đầu |

Cả bảy giá trị đều có nhãn tiếng Việt và tiếng Anh và sửa được ở Bảng điều khiển, mục Cài đặt, phần "Sửa cài đặt".
