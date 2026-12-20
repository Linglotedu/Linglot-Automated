# Báo cáo tháng / Monthly report (monthly-report)

## Mục đích

Mỗi tháng ban quản lý (BQL) nhận một báo cáo từ những gì Vinh đã ghi nhận: mỗi giáo viên dạy bao nhiêu buổi, việc trễ nào
đã xác nhận và việc nào còn chờ, duyệt bài nhanh hay chậm, lượt chấm tay, đợt kiểm tra, học viên được theo dõi, tin phụ
huynh còn chờ; rồi tổng của trung tâm và phần trăm giới hạn AI đã dùng. Báo cáo viết từ số liệu bằng mẫu tin, không do
AI viết, và không bao giờ có số tiền (Điều 17, 18; thiết kế §1.7, §6.7).

Once a month the management (BQL) gets a report built from what Vinh recorded: per teacher the lessons held, which late
items are confirmed and which still pending, how fast grading was approved, hand-graded turns, test cycles, students
followed, parent messages still waiting; then the centre's totals and the percentage of the AI limit used. It is written
from the numbers by a template, not by AI, and never contains an amount of money (Điều 17, 18; feature design §1.7, §6.7).

## Ai dùng

Chỉ ban quản lý và quản trị viên: báo cáo nêu tên người và đếm việc trễ. Gia đình và nhóm giáo viên không nhận gì. Tính
năng chỉ viết vào nhóm điều hành (`managementOnly`), nên bắt đầu ở chế độ “tự động”.

## Khi nào chạy

- Ngày mùng 1 hằng tháng (`day`), 08:00 đến 20:00 (`at`, `until`): báo cáo của tháng trước, gửi vào nhóm điều hành một
  lần. Máy tắt cả khung giờ thì bỏ qua (tin buổi sáng nêu tên), không gửi muộn; hỏi “báo cáo tháng 11” là có ngay.
- Mỗi phút: ghi lại phần trăm giới hạn AI đã dùng của tháng đang chạy (khi con số đổi), vì khi viết báo cáo tháng trước
  thì hệ thống AI chỉ còn biết tháng mới. Tháng chưa có số ghi lại thì báo cáo nói chưa có số liệu.

## Theo quy định nào

Điều 17, Điều 18; ghi nhận việc chưa làm theo Chương VI. Tính như sau (mọi số đều là đếm, không có tiền):

| Mục | Cách tính |
|---|---|
| Buổi học | buổi `held` và `cancelled` của các lớp mà giáo viên phụ trách trong tháng |
| Việc trễ (link Zoom, báo cáo buổi, kế hoạch tuần, thống kê tuần, việc khác) | các việc Vinh ghi nhận trong tháng (không tính bản nháp/chế độ thử), tách “đã xác nhận” và “chờ xác nhận”; việc BQL đã bỏ qua thì không tính |
| Duyệt bài | lượt duyệt trong tháng; số giờ trung bình từ lúc lượt mở (bài đầu tiên) đến lúc duyệt |
| Lượt chấm tay | lượt chọn trong tháng và số lượt GV đã chấm xong (Điều 7.4) |
| Đợt kiểm tra | đợt kiểm tra đã ghi xong trong tháng (Điều 8.3, 18) |
| Học viên được theo dõi | mục theo dõi mới và đã đóng trong tháng (không tính bản nháp) |
| Tin phụ huynh còn chờ | tin chuyển cho người mà chưa ai trả lời |
| Đạt đầu ra | “chưa tính”, cho tới khi trung tâm định nghĩa (F-4) |

## Lệnh

| Câu gõ (tiếng Việt / English) | Ai | Ghi chú |
|---|---|---|
| “báo cáo tháng 11”, “báo cáo tháng này đến hôm nay”, “báo cáo tháng trước” / “monthly report for November”, “monthly report for this month so far” (`report.monthly`, chỉ xem) | BQL, quản trị | Không nói tháng thì là tháng trước. Hỏi ở nhóm gia đình: một dòng ở đó, báo cáo gửi tin riêng. Giáo viên, trợ giảng, chuyên môn: không dùng được. Tháng chưa tới: Vinh nói chưa có |

## Tin nhắn mẫu

Vào nhóm điều hành (`language.control`, mặc định Việt rồi Anh), mẫu `report`: “Báo cáo tháng 11/2026 (01/11 đến 30/11)
theo Điều 17, 18. Vinh chỉ ghi những gì đã ghi nhận; không có số tiền nào trong báo cáo này.
GV Cô Lan, lớp B2.2, B2.3:
- Buổi học: 8 đã dạy, 1 hủy.
- Gửi link Zoom trễ: 0 đã xác nhận, 1 chờ xác nhận. …
Cả trung tâm: 12 buổi đã dạy, … AI: đã dùng 37.5% giới hạn của tháng. Đạt đầu ra: chưa tính (chưa có định nghĩa).” /
“Report for 11/2026 (01/11 to 30/11), under Điều 17 and 18. … GV Cô Lan, class B2.2, B2.3: - Lessons: 8 held, 1
cancelled. …”.

## Duyệt

Không cần duyệt: chỉ gửi vào nhóm điều hành và trả lời người hỏi.

## Chế độ

Bắt đầu ở “tự động” (auto), vì tính năng chỉ viết cho ban quản lý. Ở “nháp” (shadow) báo cáo chỉ là bản nháp trong nhóm
điều hành. Chế độ là cài đặt lúc chạy, không đổi bằng commit.

## Có thể sai ở đâu

- Chưa ghim nhóm điều hành: không gửi, ghi “failed” trong sổ bước (phòng điều khiển cũng cảnh báo).
- Tên giáo viên lấy từ thành viên nhóm điều hành và nhóm giáo viên; không thấy tên thì báo cáo chỉ ghi lớp.
- Lớp chưa có GV: không có dòng cho lớp đó; việc trễ của một người không phải GV của lớp nào vẫn có dòng riêng.
- Phần trăm AI của tháng chưa từng được ghi lại (máy mới cài giữa tháng): báo cáo ghi chưa có số liệu.
- Buổi học chưa được đánh dấu “đã dạy” thì chưa được đếm.

## Tắt

Đặt chế độ của “monthly-report” về “tắt” ở mục Tính năng của Bảng điều khiển.

## Cài đặt

Phạm vi `monthly-report`:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `day` | 1 | ngày trong tháng gửi báo cáo của tháng trước (1 đến 28) |
| `at` / `until` | 08:00 / 20:00 | khung giờ gửi; quá giờ thì không gửi nữa |
