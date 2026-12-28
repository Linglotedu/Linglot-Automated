# Kế hoạch tuần / Weekly plan (weekly-plan)

Vinh đọc tab KẾ HOẠCH trong file của lớp để biết buổi học, bài phải nộp, lịch thi và ngày nghỉ, và chép sẵn kế hoạch tuần mới cho giáo viên.

Quy định: BS-1 §11, §14.

## Khi nào chạy

- Đọc file mỗi 10 phút.
- Chủ nhật 08:00 (lỡ thì đến 13:30): chép tuần bình thường gần nhất sang tuần mới (số bài tăng 1) và báo nhóm giáo viên kèm link, nhờ đăng lên nhóm chính trước 13:30.
- Khi giáo viên đăng kế hoạch: đọc lại file ngay rồi so; lần đọc sau vẫn khác thì hỏi. Chưa thấy đăng thì [nhắc tiếp](teacher-watch.md) giáo viên chính.

## Lưu ý

- Tuần tìm theo ngày ở đầu cột. Bản trong tab của thầy cô được ưu tiên hơn [tab riêng của Vinh](classes-timetable.md#cài-đặt).
- Buổi không ghi giờ thì theo buổi trước hoặc lịch lớp, và Vinh hỏi. Chữ lạ được AI đọc, chỉ nhận khi từ đó có trong ô. AI đang ngừng thì chữ lạ và ảnh kế hoạch chờ, có AI lại là đọc.
- "Vở ghi" và "vở chép" là vở chép trong buổi học; "vở chữa", "vở chép chữa", "vở chép bài viết" là vở chữa bài. Lớp có riêng một cột vở chữa trong file thì "vở chép" là cả hai quyển.
- Tuần trước chỉ được hiểu lại khi cách đọc của Vinh thay đổi; chữ sửa trong ô của tuần đã qua thì không theo nữa.
- Hạn nộp: 23:59 ngày đó; thứ 7 theo `saturdayDeadline`; chủ nhật theo giờ chốt của [thống kê tuần](weekly-stats.md).
- Lời nói trong chat được ưu tiên hơn file, cho đến khi ô đó được sửa.
- Một ô gộp cho nhiều ngày: ghi nghỉ thì các ngày đó đều nghỉ; ghi buổi học hay bài nộp thì tính cho ngày đầu.
- Ngày ghi nghỉ lễ, nghỉ Tết, hoặc nghỉ từ 3 ngày liền là [ngày lớp nghỉ](../architecture.md#3-what-every-feature-shares).
- Thay đổi lớn (buổi biến mất, đổi ngày, đổi hơn 2 giờ, ngày bị xóa trống) chỉ theo khi lần đọc sau vẫn vậy, rồi hỏi; giáo viên vừa đăng kế hoạch đó thì theo ngay. Tuần mà file không ghi buổi nào, cũng không ghi nghỉ, trong khi lịch có thì giữ lịch và hỏi.
- Tuần nghỉ cả thì không chép; chủ nhật lớp nghỉ thì chép vào ngày đầu học lại. Tuần có lễ mà chưa ai báo nghỉ thì hỏi lớp có nghỉ không; đã đăng rồi thì không mời đăng.
- Ngày đã báo nghỉ thì ô ngày đó ghi nghỉ, và không dùng mất số buổi.
- Không được ghi vào tab KẾ HOẠCH thì chép vào tab riêng đó.
- Câu hỏi về file gộp một tin, mỗi điều một lần, chỉ khi lần đọc sau vẫn thấy vậy, không gửi từ 22:30 đến 07:00 hay ngày lớp nghỉ, cách tin gần nhất vào nhóm ít nhất 1 giờ (BS-8). Ngày ghi lệch ở nhiều tuần thì nói chung một câu, không hỏi từng tuần.
- Không mở được file 6 lần liền thì báo ban quản lý và theo kế hoạch đọc lần trước.
- Lớp đổi sang file khác: bài tập giữ nguyên đến khi đọc được file mới. Tuần có trong cả hai file thì bài đã nộp và điểm vẫn ở đúng bài tập đó.
- Ở "nháp": việc ghi file và tin nhắn chỉ là bản nháp.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `copyAt` | chủ nhật 08:00 | Chép tuần mới |
| `postBefore` | 13:30 | Hạn đăng kế hoạch |
| `readEveryMinutes` | 10 | Chu kỳ đọc file |
| `askFrom` / `askUntil` | 07:00 / 22:30 | Giờ được hỏi |
| `oddHours` | 2 | Đổi giờ bao nhiêu thì coi là lạ |
| `checkWeeksBack` | 4 | Số tuần cũ còn kiểm tra lỗi |
| `pictureReads` | 3 | Số ảnh kế hoạch đọc mỗi lớp mỗi tuần |
| `saturdayDeadline` | 23:59 | Hạn thứ 7 |
| `holidays` | (danh sách) | Ngày lễ để nhắc trong kế hoạch |
