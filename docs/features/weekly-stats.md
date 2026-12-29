# Thống kê bài tập tuần / Weekly stats (weekly-stats)

Vinh ghi thống kê bài tập tuần vào file lớp, chốt tuần, lập bảng điểm, cho thầy cô xem rồi đăng lên nhóm chính.

Quy định: BS-1 §5, §6, §9–§11, §14; BS-2; BS-10; BS-12; Điều 14.4, 19 b; Quy trình trợ giảng 7, 8.

## Khi nào chạy

- Hằng ngày: có bài nộp hay có điểm là ghi vào file lớp. Sáng thứ 2 (09:00) thêm tuần mới.
- Chủ nhật 20:00: chốt tuần, ghi "Chưa nộp" vào file. Nhờ trợ giảng (lớp không có thì giáo viên) chấm bài viết và gửi thống kê lên nhóm chính. Bảng chưa có trên nhóm chính thì nhắc lại sau 2 giờ kể từ lời gần nhất về bảng này, đến khi có, không nhắc từ 22:30 đến 07:00, ngày nghỉ, và khi Vinh sắp tự đăng, hay khi nhóm chính còn tin Vinh chưa đọc được. Bảng thầy cô tự đăng thì Vinh biết nhờ [kiểm tra nhóm chính](post-check.md); trả lời “gửi rồi” cũng là thôi nhắc. Lớp kèm 1-1 không có nhóm chính nên không nhắc.
- Thứ 2 09:00: bảng đủ điểm được gửi vào nhóm giáo viên và nhóm vận hành trong một tin, kèm lời sẽ đăng, rồi tệp Word (nhóm chính chỉ nhận ảnh). Ai duyệt thì được thả 👍. Còn bài chưa chấm thì nhắc giáo viên, nêu tên bạn (quá 5 bạn thì nêu số), kèm lưu ý trừ lương. Workbook Vinh có ảnh thì Vinh [tự chấm](grading.md); 10:00 mới nhắc bài Vinh không chấm được, không nhắc bài Vinh đang chấm.
- Thứ 2 11:00: đăng bảng, sau khi thầy cô có ít nhất 10 phút để xem. Bảng xong hoặc sửa sau 11:00 thì đăng 30 phút sau khi cho xem, đến 22:00.
- Từ 11:00, còn chưa chấm thì nhắc mỗi giờ, báo nhóm vận hành và ghi vào [sổ vi phạm](lapses-ledger.md). Không nhắc từ 22:30 đến 07:00, thôi nhắc từ thứ 6.
- Thứ 2 lớp [nghỉ](../architecture.md#3-what-every-feature-shares) thì hôm đó không gửi, không đăng gì; hết nghỉ trước thứ 6 thì sáng đầu tiên nhờ thầy cô chấm nốt hoặc đăng bảng.

## Lệnh

Giáo viên, trợ giảng của lớp, ban quản lý.

- "sửa Workbook của An lớp B2.2 thành 8,6" (change the score); "sửa: bỏ khen vở".
- "TAK12 của An lớp B2.2 đã hoàn thành" (done): từ thứ 6 tới lúc có bảng thì ghi là đã nộp, bảng lấy theo.
- "thống kê B2.2 đăng rồi" (already posted): Vinh thôi nhắc. Bảng thầy cô đăng từ trưa Chủ nhật thì Vinh tự nhận ra.
- "đừng nhắc gửi thống kê lớp B2.2 nữa" (stop asking for it): ban quản lý.
- "thống kê B2.2 đăng chưa" (was it posted).
- "làm lại bảng B2.2 cho cô xem", "xuất thống kê B2.2 tuần 21-27/12 ra file word" (make it, show it, export it): ảnh và tệp Word của bảng theo số liệu lúc đó; không nói tuần nào thì là tuần đang nói tới trong nhóm, chưa nói tuần nào thì từ thứ 2 đến thứ 5 là tuần trước, từ thứ 6 là tuần này; bảng tuần này, tuần trước ghi luôn vào file lớp. Vinh nói thêm bài nào chờ chấm, kết quả nào chưa có, bài nào gửi sau giờ chốt, ảnh của bạn nào chưa rõ là bài gì. Không nói lớp thì một tệp mọi lớp, mỗi lớp một trang. Không nói tuần thì từ thứ 2 đến thứ 5 là tuần trước, từ thứ 6 là tuần này.
- "bài nộp sau 20h chủ nhật lớp B2.2 vẫn tính là đã nộp nhé" (late work counts): ban quản lý, cho một lớp hoặc mọi lớp. Bảng ghi "Đã nộp", không chờ điểm.

## Trong file lớp

- Chỉ ghi vào tab riêng của Vinh ([`ownTab`](classes-timetable.md#cài-đặt)); tab của thầy cô chỉ đọc. Ô có người gõ thì giữ nguyên; điểm ghi nhầm đã bỏ thì ô Vinh ghi cũng trống lại.
- Tuần mới theo đúng kiểu tuần trước trong tab: cột, màu, ô chọn, chữ lớp quen dùng ("Done", "Đã làm đầy đủ"), tên tuần như trong kế hoạch ("ĐỢT 2: TUẦN 1"). Lớp mới bắt đầu thì ghi tuần trước (nếu có kế hoạch) rồi mới đến tuần này.
- Ô chưa có gì: trong ảnh và tệp Word ghi rõ vì sao ("Chưa có điểm", "Chưa đến hạn", "Chưa rõ" khi tuần đó Vinh mới nhận lớp nên bài có thể đã nộp trước); trong file lớp để trống cho thầy cô điền. Thầy cô kể tên từ 2 bạn đã nộp một bài thì bạn không có tên là "Chưa nộp".
- Dòng thêm cho bạn mới có số thứ tự và kiểu như các dòng khác.
- Google bận hay file chưa chia sẻ quyền sửa cho Vinh: cứ 10 phút Vinh thử ghi lại.
- Hai bạn trùng tên ngắn: nhận ra nhờ tên đầy đủ cùng dòng ở tab của thầy cô; vẫn không rõ thì để trống và nói tên.
- Chạy với lớp đang cho Vinh [nhận bài](submissions.md), kể cả khi việc đăng bảng còn ở "nháp".

## Lưu ý

- Trong ảnh bảng, bài không nộp viết chữ đỏ, bài nộp thiếu chữ cam. Điểm thấp không có màu.
- Không cần duyệt: không ai nói gì thì bảng được đăng. "không" để giữ lại, "duyệt" để đăng ngay bảng đã quá 11:00; ai trong nhóm giáo viên của lớp nói cũng được.
- Lời kèm bảng chỉ khen: lớp đủ bài, bạn làm tốt, vở đẹp nhất.
- Bạn còn thiếu nhận một tin nhẹ nhàng trong nhóm riêng (không gửi nếu gia đình chưa bật hoặc đang tạm dừng).
- Thầy cô đã tự đăng bảng thì Vinh không đăng nữa. Zalo không hiện bảng Vinh đăng (nhóm chỉ cho trưởng nhóm, phó nhóm gửi tin) thì Vinh gửi bảng nhờ thầy cô đăng; tin riêng chờ thầy cô đăng xong.
- Chưa có điểm K12 hoặc web thì chờ, xem [lấy điểm](results-import.md).
- Quá 22:00 mà tin còn trong hàng đợi thì hủy và báo ban quản lý.
- Ở "nháp": bảng và tin là bản nháp, không hỏi ai.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `weekClosesAt` | 20:00 | Giờ chốt chủ nhật |
| `lateCounts` | false | Bài nộp sau giờ chốt vẫn tính là đã nộp |
| `draftAt` / `postAt` / `until` | 09:00 / 11:00 / 22:00 | Lịch thứ 2 |
| `hourlyMinutes` | 60 | Nhắc lại khi chưa chấm |
| `askForPost` / `askEveryMinutes` | true / 120 | Nhắc gửi thống kê lên nhóm chính |
| `kinds` | 7 loại bật | Cột của bảng |
| `writeOwnTab` | true | Ghi vào file lớp |
| `notes` | true | Tin riêng cho bạn còn thiếu |
| `bestNotebook` | true | Kèm vở đẹp nhất |
| `notebookReads` / `notebookRestWeeks` | 12 / 4 | Số vở xem; số tuần không chọn lại |
| `pictureReads` | 6 | Số ảnh xem để biết bảng đã đăng |
