# Thống kê tạm thời tối thứ 6 / Friday provisional table (friday-progress)

Đăng lên nhóm chính ảnh bảng thống kê tạm thời của tuần, để các em biết bài nào còn thiếu.

Quy định: BS-1, Quy trình trợ giảng 4, Điều 14.1.

## Khi nào chạy

- Thứ 6, 20:30, không cần duyệt. Quá 22:30 thì bỏ, không đăng muộn.
- Tuần không có bài tập và điểm thì không có bảng.

## Lưu ý

- Cùng cột với [weekly-stats](weekly-stats.md): điểm đã có, "Chưa nộp" cho bài chắc chắn quá hạn, "Chưa đến hạn" hay "Chưa có điểm" cho điều chưa biết.
- Thầy cô của lớp tự đăng bảng (ảnh hoặc chữ) trong nhóm chính từ 12:00 thì Vinh không đăng.
- Tin nhắc bài thiếu trong nhóm riêng là của [nudges](nudges.md).
- Lớp không có đúng một nhóm chính: không đăng, ban quản lý được cảnh báo. Máy tắt qua giờ thì không đăng muộn.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `postAt.weekday`, `postAt.at` | 5, 20:30 | Thứ và giờ đăng |
| `until` | 22:30 | Sau giờ này không đăng |
| `byPersonFrom` | 12:00 | Từ giờ này bảng thầy cô đăng được tính |
| `kinds.<loại>` | bật, trừ `test` | Loại bài Vinh theo dõi (tính năng khác cũng theo) |
