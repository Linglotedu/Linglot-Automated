# Nhân viên và vai trò / Staff (staff)

Ghi ai là chuyên môn, nhân viên và giờ làm của họ, để Vinh biết giao việc cho ai.

Quy định: Thiết kế §3.2.

## Khi nào chạy

- Khi có lệnh.
- 08:00 hằng ngày: người nào Vinh không nhắn riêng được trong 7 ngày qua thì ghi lại, thấy trong danh sách nhân viên.

## Lệnh

Ban quản lý hoặc người quản trị, nhắn cho Vinh.

- "chuyên môn B2 là cô Hạnh" (head of B2 is Ms Hanh)
- "thêm nhân viên cô Lan" (add staff Ms Lan), "giờ làm cô Lan 8h-21h"
- "danh sách nhân viên" (staff list)

## Lưu ý

- Thay đổi được đọc lại để xác nhận; ban quản lý tự đồng ý là đủ, người khác thì chờ duyệt (#A) trong nhóm vận hành, hết hạn sau 24 giờ. Đổi ngay cả khi tính năng ở "nháp".
- Vai trò quản lý không giao bằng tin nhắn (đặt trên trang Cài đặt). Giáo viên, trợ giảng của lớp đặt ở [lớp và lịch](classes-timetable.md).
- Ai ở trong nhóm giáo viên đã xác nhận của lớp được coi là giáo viên lớp đó, cho đến khi rời nhóm.
- Tìm tên trong nhóm nhân viên, nhóm vận hành và nhóm giáo viên của lớp được nêu; trùng tên thì hỏi, kèm 4 số cuối mã Zalo. Trong nhóm gia đình chỉ tìm người đã là nhân viên.
- Chuyên môn của một lớp: xét theo lớp, rồi khối, rồi "tất cả", không có thì ban quản lý.
- Việc bài tập giao trợ giảng rồi giáo viên; giảng dạy, tiến độ giao giáo viên rồi chuyên môn; học phí, phàn nàn, nội quy giao ban quản lý.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `reachabilityAt` | 08:00 | Giờ kiểm tra có nhắn được không |
| `defaultHours` | 06:00–23:30 | Giờ làm khi chưa khai |
