# Kiểm tra nhóm chính hằng tuần / Weekly check of the main groups (post-check)

Cho ban quản lý biết lớp nào đã đưa, đưa chậm hay chưa đưa lên nhóm chính: bài tập bổ trợ, kế hoạch tuần, thống kê bài tập, báo cáo buổi học kèm record. Tính mọi nhóm chính và nhóm 1-1 có Vinh, kể cả lớp Vinh chưa làm.

Quy định: BS-9.

## Khi nào chạy

- Chủ nhật, 11:10: bài tập bổ trợ, kế hoạch của tuần tới.
- Thứ 2, 13:10: thống kê bài tập, báo cáo buổi học của tuần trước.
- 20:00 cùng ngày: kiểm tra lại, chỉ khi còn chỗ thiếu.

Bảng gửi vào nhóm điều hành, ảnh kèm tệp Word. Còn bài chưa xem hay vừa mất kết nối thì bảng ra muộn hơn, quá 3 giờ thì bỏ. Trung tâm nghỉ thì gửi vào ngày làm việc kế tiếp, hạn vẫn như cũ.

## Lệnh

Chỉ ban quản lý, hỏi tuần nào cũng được.

- "lớp nào chưa đưa kế hoạch tuần?" (which classes have not posted their weekly plan?)
- "kiểm tra báo cáo buổi học tuần trước" (check last week's lesson reports)
- "gửi cô bảng kiểm tra bằng file word" (as a Word file): cũng bảng đó, chỉ tệp Word.

## Lưu ý

- Vinh không nhắc, không tag giáo viên vì việc này.
- "?" là chưa chắc, lý do ở cột ghi chú. Chưa chắc thì không ghi "Chưa".
- Tin của giáo viên chỉ giữ 7 ngày để tra lỗi, sau đó chỉ còn ai đưa gì, lúc nào.
- Người của trung tâm: có vai trò, hoặc ở nhóm giáo viên, nhóm điều hành. Bài từ tài khoản Linglot cũng tính; file của người khác chỉ nêu ở ghi chú.
- Thống kê tạm thời hôm thứ 6 không tính là thống kê của tuần. Thấy bảng của tuần thì báo cho [thống kê tuần](weekly-stats.md).
- Giờ học theo lịch của lớp; lớp chưa có trong hệ thống thì theo kế hoạch đã đưa.
- Vào một nhóm, Vinh đọc lại tin cũ một lần, đủ để kiểm tra tuần trước.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `homework.weekday`, `.by` | 7, 11:00 | Hạn bài tập bổ trợ, kế hoạch |
| `results.weekday`, `.by` | 1, 13:00 | Hạn thống kê |
| `afterMinutes` | 10 | Gửi bảng sau hạn mấy phút |
| `again` | 20:00 | Giờ kiểm tra lại |
| `report.onTimeHours`, `.fairHours` | 3, 8 | Giờ sau buổi học: kịp thời, tương đối kịp thời |
