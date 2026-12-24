# Nhắc học viên nộp bài / Homework reminders (nudges)

## Mục đích

Vinh đòi bài trong nhóm riêng của từng bạn, theo kế hoạch tuần của lớp: đến hạn bài gì thì nhắc bài đó, còn thiếu gì thì nêu
đúng thứ đó, nộp rồi thì thôi. Mỗi lần một bạn chỉ nhận một tin, chỉ về bài của chính bạn ấy.

## Ai dùng

- **Học viên**: nhận tin trong nhóm riêng (Vinh xưng "thầy").
- **GV, TA của lớp, ban quản lý** (chuyên môn chỉ nhắc cả lớp): nhờ nhắc cả lớp hay một bạn, tạm dừng nhắc, báo bạn đi học lại.

## Khi nào chạy

| Lúc | Nhắn gì | Cho ai |
|---|---|---|
| Thứ 2–6, 19:30 | Mọi bài còn thiếu tới hôm nay, một câu ngắn, mỗi ngày một lần | Bạn còn thiếu |
| Thứ 6, sau bảng tạm thời (muộn nhất 21:00) | Bài còn thiếu trong tuần | Bạn còn thiếu mà 19:30 chưa được nhắc |
| Thứ 7, 19:30 | Mọi bài còn thiếu | Bạn đã xin nộp muộn có lý do chính đáng (xem [chuyển lời](handoff.md)) |
| Thứ 7, 08:00 | Một câu chung | Mọi bạn, khi tuần có bài |
| Chủ nhật, 08:00 | Bài còn thiếu và giờ chốt | Bạn còn thiếu |
| Tối thứ 7, khi báo cáo buổi học đã lên | Nộp Workbook trong chủ nhật | Bạn chưa nộp, lớp học tối thứ 7 |

- TAK12 và bài web (Shadowing, tóm tắt) Vinh không thấy được nộp, nên tin lời em (xem [nhận bài nộp](submissions.md)) cho
  đến khi có danh sách kết quả.
- Mỗi lần chạy một lần; máy tắt quá giờ đóng thì bỏ, tin buổi sáng ghi lại. Nội dung tính lại lúc gửi theo kế hoạch mới nhất.
- **Không nhắn**: nhóm riêng chưa xác nhận hoặc gia đình chưa bật; bạn đang ốm hay tạm dừng; bạn vừa gửi ảnh trong 24 giờ mà Vinh
  chưa biết là bài nào; tuần nghỉ. Sau 20:00 chủ nhật tuần đã chốt; bạn được gia hạn thì nhắc theo hạn mới.

## Theo quy định nào

BS-1 (§6, §7, §9, §13, §14). Quy trình trợ giảng 3, 5; Điều 11.2, 14.2 (khác nhau thì theo BS-1).

## Lệnh

Nói bằng lời thường; tên không rõ thì Vinh hỏi lại.

| Ví dụ (Việt / English) | Ai | Làm gì |
|---|---|---|
| "nhắc lớp B2.2 nộp bài" / "remind B2.2 to hand in" | GV, TA của lớp, chuyên môn, BQL | Đọc lại ai sẽ được nhắc, ai không và vì sao; "ok" thì nhắn riêng từng bạn. Mỗi lớp một lần một ngày |
| "nhắc bạn nộp bài" (trong nhóm riêng của bạn đó, có gọi Vinh) | GV, TA của lớp, BQL | Nhắc ngay, mỗi ngày một lần |
| "tạm dừng nhắc Minh lớp B2.2 đến 27/12" / "pause nudges for Minh" | GV, TA của lớp, BQL | Không nêu ngày: đến khi báo đi học lại; tối đa 60 ngày |
| "Minh lớp B2.2 đi học lại rồi" / "Minh is back" | GV, TA của lớp, BQL | Nhắc lại như thường |

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/nudges/` (`daily`, `again`, `friday`, `saturday`, `sunday`, `saturday-class`, `nudge`), theo
`language.family`. Ví dụ `daily`: "Hiền ơi, em còn thiếu vở ghi, Workbook và TAK12. Em nộp vào nhóm này giúp thầy nhé." Câu `saturday` và `saturday-class` là câu của cô Hà, giữ nguyên chữ.

## Duyệt

Nhóm riêng không cần duyệt từng tin. Ở "cần duyệt", GV của lớp duyệt danh sách mỗi lần nhắn. Lệnh nhắc cả lớp chờ người gõ đồng
ý bản đọc lại; đồng ý trong giờ im lặng thì Vinh giữ lại và kiểm tra lại trước khi nhắn.

## Chế độ

Bắt đầu ở "nháp": tin Vinh tự nhắc là bản nháp; tin có người nhờ và đã đồng ý thì gửi thật. "Tự động": nhắn thẳng, chỉ ở nhóm riêng đã bật.

## Có thể sai ở đâu

- **Kế hoạch tuần chưa vào hệ thống**: không có bài thì không nhắn.
- **Em nói đã làm mà chưa làm**: Vinh tin lời em cho đến khi có danh sách kết quả.
- **Thầy cô quên báo bạn đi học lại**: bạn không được nhắc nữa.
- **Báo cáo tối thứ 7 không lên**: tin Workbook không đi; 08:00 chủ nhật vẫn nêu bài thiếu.

## Tắt

Đặt chế độ của "nudges" về "tắt" ở mục Tính năng. Bạn đang tạm dừng vẫn được ghi nhớ.

## Cài đặt

Phạm vi `nudges`, đổi được cho từng lớp. `at` là giờ bắt đầu, `until` quá giờ thì bỏ:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `daily` | thứ 2–6, 19:30–21:00 | nhắc bài trong ngày |
| `again` | không ngày nào, 21:30–22:30 | hỏi lại TAK12, bài web cùng tối (chỉ khi trung tâm bật lại) |
| `friday` | 21:00–23:00 | `at`: muộn nhất khi chưa có bảng tạm thời |
| `saturday` / `sunday` | 08:00–11:00 / 08:00–12:00 | tin chung / bài còn thiếu |
| `saturdayClassFrom` | 17:00 | buổi thứ 7 từ giờ này là lớp tối |
| `kinds.<loại>` | mọi loại bật, trừ `test` | loại bài được nhắc |

Giờ chốt tuần là `weekly-stats.weekClosesAt` (20:00).
