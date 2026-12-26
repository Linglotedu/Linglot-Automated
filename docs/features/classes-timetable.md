# Lịch học các lớp / Class timetables (classes-timetable)

Giữ lịch từng lớp: giờ học, ngày bắt đầu, buổi và đợt nghỉ, người dạy, link phòng, file lớp. Các tính năng khác đọc lịch này.

Quy định: Điều 8, 10.1; BS-1 §12.

## Khi nào chạy

- Khi có người nói.
- 00:05 mỗi đêm: lập buổi học 14 ngày tới.
- Lưu link file, file đổi danh sách, hoặc trước khi bắt đầu với lớp: tự đọc cả lớp.

## Lệnh

Ban quản lý đổi được mọi thứ; giáo viên hủy, dời buổi lớp mình.

- "B1.7 nghỉ thứ 5 tuần này" (no class this Thursday).
- "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau".
- "Lớp B2.2: GV chính cô Lan", "lớp B2.2 link phòng học …", "đọc lại file B1.9".

## Lưu ý

- Ban quản lý nói là làm ngay; giáo viên đổi link phòng thì chờ duyệt.
- **Chat thắng file**: Vinh sửa đúng ô trong tab KẾ HOẠCH và nói ô nào. Người sửa ô ấy sau đó thì theo file.
- Ô người khác gõ bị sửa thì nhóm giáo viên được báo.
- Chưa ai nói ai dạy thì Vinh đọc từ file lớp và nhóm giáo viên; lời người nói thắng. Tên trùng thì hỏi; chưa thấy trên Zalo thì tìm lại mỗi giờ (7h–22h).
- Ngày không ghi năm: năm nay, hoặc năm sau nếu đã qua hơn 60 ngày.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `generateAt` | 00:05 | Giờ lập buổi học |
| `horizonDays` | 14 | Số ngày lập trước |
| `defaultDurationMin` | 105 | Phút một buổi khi không nói |
| `cycleLength` | 24 | Số buổi một khóa |
| `newCycleLength`, `newCycleFrom` | 26, 2026-12-01 | Khóa mở từ ngày này (trừ IELTS) |
| `ownTab` | THỬ NGHIỆM TRỢ GIẢNG | Tab riêng của Vinh trong file lớp |
| `writePeopleTabs` | bật | Ghi vào tab của giáo viên; ô đã gõ chỉ sửa khi lịch đổi qua chat |
