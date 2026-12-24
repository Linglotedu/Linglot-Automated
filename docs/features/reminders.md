# Nhắc lịch học / Lesson reminders (reminders)

Trước mỗi buổi học, Vinh nhắc nhóm chính của lớp một câu: "Các em nhớ lịch học hôm nay nhé!" (Remember your lesson today!).

Quy định: BS-1 §4, §6, §13.

## Khi nào chạy

- 30 phút trước giờ học (`soonBeforeMin`), một lần cho mỗi buổi.
- Bot tắt lúc đó thì nhắc bù, nhưng chỉ tới giờ học; quá giờ thì bỏ và tin buổi sáng nêu tên.

## Lưu ý

- Buổi đã hủy, đang nghỉ, hoặc thêm vào sau giờ bắt đầu thì không nhắc. Buổi đổi giờ được nhắc theo giờ mới.
- Lớp không có đúng một nhóm chính đã xác nhận: không đăng, báo ban quản lý một lần mỗi ngày.
- Vinh theo giờ trong lịch; giờ học đổi thì phải đổi lịch.
- Ở "cần duyệt", ban quản lý được hỏi từng lần; không trả lời thì không đăng.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `soonBeforeMin` | 30 | Số phút trước giờ học; đặt riêng được cho từng lớp, đổi được bằng lời (10–180) |
