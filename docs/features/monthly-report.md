# Báo cáo tháng / Monthly report (monthly-report)

## Mục đích

Mỗi tháng ban quản lý nhận một báo cáo từ những gì Vinh đã ghi nhận: mỗi giáo viên dạy bao nhiêu buổi, việc trễ đã xác nhận
và còn chờ, duyệt bài nhanh hay chậm, đợt kiểm tra, học viên được theo dõi, tin phụ huynh còn chờ, tổng của trung tâm và phần
trăm giới hạn AI đã dùng. Báo cáo viết bằng mẫu từ số liệu và không bao giờ có số tiền.

Once a month the management gets a report from what Vinh recorded, per teacher and for the centre, written by a template from
the numbers. It never contains an amount of money.

## Ai dùng

Chỉ ban quản lý và quản trị viên. Tính năng chỉ viết vào nhóm điều hành (`managementOnly`).

## Khi nào chạy

- Mùng 1 hằng tháng (`day`), 08:00–20:00 (`at`, `until`): báo cáo tháng trước, một lần. Máy tắt cả khung giờ thì bỏ qua
  (tin buổi sáng nêu tên); hỏi lại là có ngay.
- Mỗi phút: ghi phần trăm giới hạn AI của tháng đang chạy, để báo cáo tháng sau có số.

## Theo quy định nào

Điều 17, 18; việc chưa làm theo Chương VI. Mọi số là đếm: buổi đã dạy và hủy, việc trễ theo loại (đã xác nhận / chờ; việc ban
quản lý bỏ qua không tính), lượt duyệt bài và thời gian trung bình, lượt chấm tay (Điều 7.4), đợt kiểm tra (Điều 8.3, 18), học
viên được theo dõi, tin phụ huynh còn chờ. "Đạt đầu ra" ghi "chưa tính" cho tới khi trung tâm định nghĩa.

## Lệnh

"báo cáo tháng 11", "báo cáo tháng này đến hôm nay" / "monthly report for November" (`report.monthly`, chỉ xem). Không nói tháng
thì là tháng trước. Chỉ ban quản lý và quản trị; hỏi ở nhóm gia đình thì báo cáo gửi tin riêng.

## Tin nhắn mẫu

Mẫu `packs/linglot/templates/monthly-report/` (`report`), vào nhóm điều hành:

> Báo cáo tháng 11/2026 (01/11 đến 30/11) theo Điều 17, 18. … GV Cô Lan, lớp B2.2, B2.3: - Buổi học: 8 đã dạy, 1 hủy. …

## Duyệt

Không cần.

## Chế độ

Bắt đầu ở "tự động" vì chỉ viết cho ban quản lý. Ở "nháp" báo cáo là bản nháp.

## Có thể sai ở đâu

- Chưa ghim nhóm điều hành: không gửi, có cảnh báo.
- Không thấy tên giáo viên: báo cáo chỉ ghi lớp. Lớp chưa có GV: không có dòng.
- Máy mới cài giữa tháng: phần AI ghi chưa có số liệu.
- Buổi chưa đánh dấu "đã dạy" chưa được đếm.

## Tắt

Đặt chế độ của "monthly-report" về "tắt" ở mục Tính năng.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `day` | 1 | ngày gửi báo cáo tháng trước (1–28) |
| `at` / `until` | 08:00 / 20:00 | khung giờ gửi |
