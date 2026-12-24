# Em vắng và kèm bù / Absent students and make-up lessons (make-up)

Em nghỉ 2 buổi liền thì Vinh hỏi ban quản lý số buổi kèm bù, giao giáo viên và nhắc đến khi dạy xong. Em vắng được gửi lại bài. Em nghỉ ốm lâu thì Vinh hỏi đã đi học lại chưa.

Quy định: BS-1 §12, §14.

## Khi nào chạy

- 08:30: ai nghỉ 2 buổi liền trong 14 ngày thì hỏi nhóm điều hành, mỗi đợt một lần.
- Có số buổi: giao vào nhóm giáo viên. Chưa dạy thì nhắc 08:00 thứ 2 và 3 ngày một lần.
- 09:00 hôm sau buổi vắng: gửi nhóm riêng record, nội dung, bài về nhà (chờ record tối đa đến ngày thứ 3).
- Em tạm dừng nhắc bài đủ 7 ngày (chưa hẹn ngày về), rồi mỗi 7 ngày: hỏi nhóm giáo viên.

## Lệnh

- Ban quản lý: "Khôi kèm 1 buổi", "Khôi không kèm" (Khôi gets 1 make-up lesson).
- Giáo viên: "đã kèm Khôi buổi 12" (make-up done), "Khôi đi học lại rồi" (Khôi is back).
- Nhân viên: "còn bạn nào chưa kèm bù không" (who still needs a make-up lesson).

## Lưu ý

- Chỉ ban quản lý chốt số buổi. Vinh đề xuất 1 buổi cho mỗi 2 buổi nghỉ.
- Vắng lấy từ báo cáo buổi học, tab DANH SÁCH của file lớp, hoặc tin gia đình. Buổi không có thông tin thì không nối hai buổi vắng.
- Trùng tên, không rõ bạn nào: không tính.
- Em ốm hoặc đang tạm dừng: tin bài không kèm bài về nhà.
- Ở "nháp" không ghi gì, nên khi bật Vinh hỏi lại các trường hợp còn mới.

## Cài đặt

Ghi đè được theo lớp.

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `absences` | 2 | Nghỉ liền bấy nhiêu buổi thì hỏi |
| `checkAt` | 08:30 | Giờ xem điểm danh |
| `remindAt` / `remindEveryDays` | 08:00 / 3 | Nhắc buổi kèm chưa dạy |
| `lessonAt` | 09:00 | Giờ gửi bài cho em vắng |
| `backEveryDays` | 7 | Nhịp hỏi em đã đi học lại chưa |
