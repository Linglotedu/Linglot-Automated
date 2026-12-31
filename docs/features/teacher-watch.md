# Theo dõi giáo viên / Teacher watch (teacher-watch)

Vinh nhắc giáo viên những việc quanh buổi học và theo tiếp những việc đã nhờ. Tin vào nhóm giáo viên của lớp (chưa có thì nhắn riêng giáo viên chính).

Quy định: BS-1 §6, §11–§14; BS-8; BS-11; Điều 19 b, 22; Quy trình giáo viên 1, 3, 7.

## Khi nào chạy

- Có học viên mới vào lớp đang học: ba phút sau khi câu chuyện trong nhóm xong (kể cả ngày lớp nghỉ), nhắc giáo viên đủ các bước nhận bạn mới (chào, gửi tài liệu và file sách, buổi đầu, hai buổi sau); thả tim hay trả lời là xong.
- 15 phút trước giờ học: buổi đầu của học viên mới thì nhắc cho bạn ở lại 5 phút để hướng dẫn nộp bài; buổi thứ 2, thứ 3 thì nhắc để ý bạn học và hòa nhập ra sao; lớp mới khai giảng thì nhắc theo dõi cả lớp trong 3 buổi đầu. Bật `beforeLesson.every` thì buổi nào cũng nhắc.
- 9:00 sáng sau buổi thứ 3: hỏi giáo viên bạn nào học chính thức, để chốt sĩ số; giáo viên trả lời là xong, thả tim thì chưa.
- 5 phút trước giờ học, chưa có link Zoom/Meet ở nhóm chính (lớp 1-1: nhóm 1-1): tag giáo viên, mỗi buổi một tin. Link gửi sau đó chỉ được ghi lại.
- Sau buổi học 1 giờ chưa có báo cáo: nhắc.
- Báo cáo lên rồi 5 phút chưa có link record: nhắc. Đầu báo cáo sai ngày hoặc số buổi: hỏi ngay.
- 08:00 hôm sau: kiểm tra file lớp có báo cáo và điểm danh (chỉ đọc).
- Thứ 7 21:30: nhắc bài chưa chấm (trợ giảng, không có thì giáo viên). Vinh chấm Workbook thì chỉ còn bài của bạn được [chấm tay](hand-marked.md): nhắc giáo viên chính, nêu tên bạn.

## Lưu ý

- Theo tiếp việc đã nhờ (của mọi tính năng): 1 giờ chưa thả tim hay trả lời thì hỏi "nhận được chưa", nêu rõ việc gì; 8 giờ chưa làm thì nhắc; thêm 2 giờ thì báo nhóm vận hành. Không nhắc dồn (BS-8): hỏi "nhận được chưa" một lần cho mọi việc, 1 giờ sau tin cuối; lời nhắc cách tin trước ít nhất 30 phút. Ban quản lý tag người khác sau lời nhờ ("@Lan gửi lại cho HS nhé") là đã giao việc cho người ấy: Vinh không hỏi "nhận được chưa", lời nhắc tag cả hai; giao sau lời nhắc thì người ấy được nhắc một lần rồi mới báo nhóm vận hành.
- Người được hỏi và gắn thẻ là giáo viên chính. Lớp có người khác lo việc thì đặt `asked` cho lớp đó: mọi tính năng nhắc người ấy thay, cả việc đã nhờ từ trước. Người ấy rời nhóm giáo viên thì lại là giáo viên chính; sổ vi phạm vẫn ghi cho giáo viên chính.
- Không nhắc lại từ 22:30 đến 07:00. Tin đầu đi đúng giờ; nếu trễ hơn 30 phút vào ban đêm (bot vừa tắt) thì chờ sáng.
- Nhắc chấm bài và hỏi đầu báo cáo: thả tim hay trả lời là xong.
- Học viên mới là bạn thêm vào từ hôm sau ngày Vinh có danh sách lớp; bạn đã có nhóm riêng từ hôm trước thì không phải. Buổi bạn vắng không tính. Từ nửa lớp trở lên vào cùng một ngày là danh sách mới của lớp, không phải học viên mới. Lớp mới khai giảng: kế hoạch ghi buổi 1 đến 3 và không ghi “đợt 2”; lớp 1-1 không tính.
- Báo cáo nhận ra theo tiêu đề hoặc ít nhất 4 trong 5 mục (2–3 mục thì AI xem lại); đọc được cả báo cáo dạng bảng hoặc ảnh. AI đang ngừng thì ảnh chờ tới 20 giờ, có AI lại là đọc, tính từ lúc gửi; trong lúc chờ không nhắc thiếu báo cáo.
- Link muộn và báo cáo muộn hơn 3 giờ được ghi vào [sổ vi phạm](lapses-ledger.md) như một sự việc, không tính tiền.
- Lớp chưa có đúng một nhóm chính đã xác nhận thì không nhắc link và báo cáo.
- Ở "nháp": tin là bản nháp, không theo tiếp; link, báo cáo và sự việc vẫn ghi.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `linkAlertBeforeMin` | 5 | Nhắc link trước giờ học |
| `beforeLesson.min` / `.first` / `.every` | 15 / 0 / tắt | Nhắc trước giờ học mấy phút / số buổi đầu theo dõi học viên mới, lớp mới (quy định là 3; 0 = chưa bật) / nhắc cả buổi không có gì mới |
| `reportNudgeAfterMin` / `reportLateAfterMin` | 60 / 180 | Nhắc báo cáo / tính là muộn |
| `recordingWaitMin` | 5 | Chờ link record |
| `markingAt` | thứ 7 21:30 | Nhắc chấm bài |
| `sheetCheckAt` | 08:00 | Kiểm tra file lớp |
| `seenAfterMin` / `remindAfterMin` / `escalateAfterMin` | 60 / 480 / 120 | Theo tiếp việc đã nhờ |
| `asked` | trống | Zalo id của người được nhắc thay giáo viên chính; đặt cho từng lớp bằng [dòng lệnh](../server.md#day-to-day) |
| `quietFrom` / `quietUntil` | 22:30 / 07:00 | Không nhắc lại |
