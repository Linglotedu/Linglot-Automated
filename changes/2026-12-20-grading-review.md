---
kind: feature
---
Chấm bài workbook: giáo viên duyệt bài Vinh chấm bằng tin nhắn. Sáng Chủ nhật (08:00) giáo viên của lớp nhận qua tin nhắn
riêng lượt bài cả tuần: một tin tóm tắt (từng bạn, điểm, câu chưa chắc, nộp muộn, bạn nào chờ đáp án hay chờ ngân sách) rồi
ảnh bài đánh dấu đỏ, bạn có câu chưa chắc trước. Trả lời "ok" là duyệt đúng lượt đó; "ok hết" tính cả câu chưa chắc theo cách
Vinh đọc. Muốn sửa thì nhắn bình thường: "Minh câu 3 đúng, câu 5 sai; An 8,5", "An câu 5 sai, đáp án là went", "Nhận xét của
Minh: …", "Bài Minh để chị chấm tay", "Chấm lại bài của Hà", "Cho chị xem bài của Hà", "B2.2 chấm xong chưa?". Mỗi lần sửa
Vinh đọc lại kèm điểm mới và chỉ sửa sau "ok"; tên trùng hai bạn thì hỏi lại. Bài nộp muộn chấm xong thì 18:00 gửi thêm. 20:00
Chủ nhật chưa duyệt thì nhắc; 11:00 thứ 2 vẫn chưa duyệt thì báo ban quản lý (ban quản lý duyệt thay được: "duyệt bài chấm
lớp B2.2") và ghi nhận cho giáo viên theo Điều 19 b, không có số tiền. Ở chế độ nháp mọi tin chỉ là bản nháp. Chưa có bài nào
gửi lại cho học sinh (bước sau). Cài đặt mới: `grading.batchAt`, `reminderAt`, `bqlAt`, `lateBatchAt`, `imagesPerMessage`.
<!-- en -->
Workbook grading: the teacher reviews Vinh's grading by message. On Sunday morning (08:00) the class's teacher gets, by
direct message, the week's batch: one summary (each student, score, unsure answers, late work, who waits for a key or the
budget) then the pages marked in red, unsure ones first. Replying "ok" approves that batch only; "ok hết" also counts unsure
answers as Vinh read them. Corrections are ordinary messages: "Minh câu 3 đúng, câu 5 sai; An 8,5", "An câu 5 sai, đáp án là
went", "Nhận xét của Minh: …", "Bài Minh để chị chấm tay", "Chấm lại bài của Hà", "Cho chị xem bài của Hà", "B2.2 chấm xong
chưa?". Each change is read back with the new scores and made only after "ok"; a name two students share is asked. Late work
graded later goes at 18:00. Not approved by Sunday 20:00: a reminder; still not by Monday 11:00: the management is told (and
may approve: "duyệt bài chấm lớp B2.2") and a fact is noted for the teacher under Điều 19 b, never an amount. In trial mode
every message is a draft. Nothing goes back to students yet (next step). New settings: `grading.batchAt`, `reminderAt`,
`bqlAt`, `lateBatchAt`, `imagesPerMessage`.
