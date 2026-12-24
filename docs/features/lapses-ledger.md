# Sổ việc chưa làm đúng quy chế / Lapses ledger (lapses-ledger)

Các tính năng khác ghi việc giáo viên, trợ giảng chưa làm đúng quy chế (link Zoom, báo cáo buổi học, kế hoạch tuần, thống kê, chấm bài muộn, lượt chấm tay, họp). Ban quản lý xem, xác nhận hoặc bỏ. Vinh chỉ ghi sự việc, không tính tiền, không đánh giá người.

Quy định: Điều 19–22.

## Khi nào chạy

- Thứ 2, 08:30 (quá 12:00 thì bỏ): nhóm điều hành nhận số việc tuần trước của từng giáo viên. Không có việc thì không gửi.

## Lệnh

Chỉ ban quản lý và quản trị.

- "tháng này GV nào trễ báo cáo nhiều" (who was late the most this month); không nói kỳ thì là tháng này.
- "tổng kết việc trễ tuần trước" (lapse summary last week).
- "xác nhận 1, 3; bỏ 2 vì mất điện" (confirm 1, 3; dismiss 2, power cut): ghi ngay, không hỏi lại.

## Lưu ý

- Số thứ tự theo danh sách gần nhất người đó đã hỏi. Số không có hoặc tên không rõ thì không ghi gì.
- Đổi ý thì nói lại; quyết định sau thay quyết định trước.
- Việc đã bỏ và việc ghi ở chế độ nháp không vào tin thứ 2. Ở "nháp" chưa xác nhận được.
- Việc đã xác nhận vào [báo cáo tháng](monthly-report.md).

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `weekly.weekday` / `.at` / `.until` | 1 / 08:30 / 12:00 | Ngày và khung giờ tin tuần trước |
| `maxItems` | 30 | Số việc nhiều nhất trong một danh sách |
