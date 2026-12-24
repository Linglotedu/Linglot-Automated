# Thống kê bài tập tuần / Weekly stats (weekly-stats)

Vinh chốt bài tập tuần, lập bảng điểm, cho thầy cô xem rồi đăng lên nhóm chính.

Quy định: BS-1 §5, §6, §9–§11, §14; Điều 14.4, 19 b; Quy trình trợ giảng 7, 8.

## Khi nào chạy

- Chủ nhật 20:00: chốt tuần.
- Thứ 2 09:00: bảng đủ điểm được gửi vào nhóm giáo viên và nhóm vận hành. Còn bài chưa chấm thì nhắc giáo viên (kèm lưu ý trừ lương).
- Thứ 2 11:00: đăng bảng. Bảng xong muộn thì đăng 30 phút sau khi cho xem, đến 22:00.
- Từ 11:00, còn chưa chấm thì nhắc mỗi giờ, báo nhóm vận hành và ghi vào [sổ vi phạm](lapses-ledger.md). Thôi nhắc từ thứ 6.

## Lệnh

Giáo viên, trợ giảng của lớp, ban quản lý.

- "sửa Workbook của An lớp B2.2 thành 8,6" (change the score); "sửa: bỏ khen vở".
- "thống kê B2.2 đăng rồi" (already posted).
- "thống kê B2.2 đăng chưa" (was it posted).

## Lưu ý

- Không cần duyệt: không ai nói gì thì bảng được đăng. "không" để giữ lại; "duyệt" để đăng ngay bảng đã quá 11:00.
- Lời kèm bảng chỉ khen: lớp đủ bài, bạn làm tốt, vở đẹp nhất.
- Bạn còn thiếu nhận một tin nhẹ nhàng trong nhóm riêng (không gửi nếu gia đình chưa bật hoặc đang tạm dừng).
- Thầy cô đã tự đăng bảng thì Vinh không đăng nữa.
- Chưa có điểm K12 hoặc web thì chờ, xem [lấy điểm](results-import.md).
- Quá 22:00 mà tin còn trong hàng đợi thì hủy và báo ban quản lý.
- Ở "nháp": bảng và tin là bản nháp, không hỏi ai.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `weekClosesAt` | 20:00 | Giờ chốt chủ nhật |
| `draftAt` / `postAt` / `until` | 09:00 / 11:00 / 22:00 | Lịch thứ 2 |
| `hourlyMinutes` | 60 | Nhắc lại khi chưa chấm |
| `kinds` | 7 loại bật | Cột của bảng |
| `notes` | true | Tin riêng cho bạn còn thiếu |
| `bestNotebook` | true | Kèm vở đẹp nhất |
| `notebookReads` / `notebookRestWeeks` | 12 / 4 | Số vở xem; số tuần không chọn lại |
| `pictureReads` | 6 | Số ảnh xem để biết bảng đã đăng |
