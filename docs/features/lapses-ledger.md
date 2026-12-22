# Sổ việc chưa làm đúng quy chế / Lapses ledger (lapses-ledger)

## Mục đích

Các tính năng khác ghi lại những việc giáo viên, trợ giảng chưa làm đúng quy chế (Chương VI): link Zoom muộn, báo cáo buổi học muộn,
kế hoạch tuần muộn, thống kê muộn, chấm bài muộn, chưa chấm tay theo lượt. Tính năng này trả lời khi ban quản lý hỏi ("tháng này GV nào
trễ báo cáo nhiều") bằng một danh sách đánh số để xác nhận hoặc bỏ, và sáng thứ 2 gửi một tin ngắn đếm việc tuần trước. Vinh chỉ ghi sự
việc (ngày, điều quy chế, bằng chứng), không bao giờ tính tiền hay gọi ai là "lười", "kém".

English: lapses are kept as facts; the management asks for them, confirms or dismisses them, and gets a short Monday count. Never an amount.

## Ai dùng

Chỉ ban quản lý (BQL, quản trị). Người khác bị từ chối; trong nhóm gia đình không có gì lộ ra.

## Khi nào chạy

- Thứ 2 08:30 (đến 12:00, không gửi muộn): một tin vào nhóm điều hành, mỗi giáo viên một dòng với số việc tuần trước theo loại; việc đã
  bỏ và việc ghi ở chế độ nháp không tính; không có việc thì không gửi.
- Khi BQL hỏi hoặc trả lời. Một danh sách tối đa `maxItems` (30) việc.

## Theo quy định nào

Chương VI: Điều 19–22. Vinh không tính mức xử lý hay tiền: BQL quyết định. Việc đã xác nhận vào báo cáo tháng.

## Lệnh

| Câu nói (tiếng Việt / English) | Ghi chú |
|---|---|
| "tháng này GV nào trễ báo cáo nhiều", "danh sách lỗi tháng 11" / "who was late the most this month" (`lapses.list`, chỉ đọc) | Kỳ, loại việc, tên người đều hỏi được |
| "tổng kết việc trễ tuần trước" / "lapse summary last week" (`lapses.week`, chỉ đọc) | Tuần nào cũng được |
| "xác nhận 1, 3; bỏ 2 vì mất điện", "xác nhận cô Lan 22/12" / "confirm 1, 3; dismiss 2 because of a power cut" (`lapse.confirm`, `lapse.dismiss`) | Số theo danh sách gần nhất người đó đã hỏi |

Số không có, người không rõ, một ngày có hai việc: Vinh không ghi gì và nói cần làm gì. Đổi ý thì nói lại; quyết định sau thay quyết định
trước, cả hai nằm trong nhật ký.

## Tin nhắn mẫu

`packs/linglot/templates/lapses-ledger/` (`list`, `week`). Tin thứ 2: "Tuần 14/12 đến 20/12, việc giáo viên chưa làm đúng quy chế: 3 việc.
- Cô Lan: báo cáo muộn 2, link Zoom muộn 1" / "Week 14/12 to 20/12, what teachers did not do as the rules require: 3 items."

## Duyệt

Xác nhận và bỏ ghi ngay, rồi Vinh nói lại: "Em đã ghi: xác nhận 2 việc, bỏ 1 việc."

## Chế độ

Bắt đầu ở "tự động" (`managementOnly`). Ở "nháp": số thứ tự không lưu nên chưa xác nhận được.

## Có thể sai ở đâu

- Tên người lấy từ thành viên nhóm điều hành; chưa đọc được thì ghi mã người đó.
- Hỏi một danh sách khác thì số cũ không còn dùng được.

## Tắt

Đặt chế độ của "lapses-ledger" về "tắt" ở mục Tính năng của Bảng điều khiển. Sự việc vẫn được các tính năng khác ghi; hỏi và xác nhận không còn.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `weekly.weekday` / `weekly.at` / `weekly.until` | 1 / 08:30 / 12:00 | Ngày và khung giờ tin tuần trước |
| `maxItems` | 30 | Số việc nhiều nhất trong một danh sách |
