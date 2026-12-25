# Nhận bài nộp / Submissions (submissions)

Vinh nhận ảnh, file và link bài tập học viên, phụ huynh gửi, xếp vào bài trong kế hoạch tuần và thả 👍.

Quy định: BS-1 §7, §9; Điều 14; Quy trình trợ giảng 3, 6.

## Khi nào chạy

- Người không phải nhân viên gửi ảnh, file hoặc link (Drive, Docs, Google Photos, OneDrive, Dropbox) trong lớp đang học. Không nhận video, âm thanh.
- Tin gửi liền nhau trong 2 phút tính là một lần nộp.

## Lệnh

- Học viên, phụ huynh: "em làm xong TAK12 rồi ạ" (I have done TAK12).
- Giáo viên: "Minh nộp Workbook rồi" (Minh handed in Workbook), ghi ngay; "cho Hiền nộp K12 đến 27/12" (extend), đọc lại và chờ "ok", rồi báo gia đình.
- "lớp B2.2 còn ai chưa nộp bài" (who has not handed in).

## Lưu ý

- Nơi nhận: nhóm riêng đã xác nhận và tin 1-1 (👍 ở tin đầu). Nhóm chưa xác nhận chỉ ghi nội bộ. Ở nhóm chính chỉ nhận khi người gửi thuộc đúng một gia đình của lớp; link không kèm gì thì bỏ qua.
- Xếp bài theo chú thích trước, rồi theo bài đến hạn gần nhất; khi cần thì đọc ảnh, một lần cho cả đợt, kèm lời nhắn 5 phút trước đó.
- "Em nộp rồi" được tin, cả bài giấy: ghi nhận, thả 👍, thôi nhắc bài đó. Bảng của thầy cô vẫn cho thấy bài giấy chưa có ảnh.
- Lớp được bật trả lời gia đình (`qa.answers`): bài giấy cần ảnh, chưa thấy thì Vinh nói; vở không rõ của môn nào thì hỏi; khen vở sạch tối đa một lần một tuần cho mỗi quyển.
- Ảnh chụp TAK12, Shadowing chuyển sang [ghi điểm](scores-capture.md).
- Ảnh mờ: báo nhóm giáo viên để thầy cô nhờ em chụp lại. Lớp được bật trả lời gia đình thì Vinh tự nhờ em, một lần, trong nhóm riêng đã xác nhận.
- **Tuần mới nhận lớp** (có danh sách lớp, hoặc vào nhóm riêng của bạn, khi tuần đã bắt đầu): có danh sách lớp và kế hoạch tuần rồi thì Vinh đọc lại tin tuần này trong nhóm riêng của từng bạn (một lần, không thả like, không nhắn gì) để ghi bài đã nộp. Nhận từ thứ 4 trở đi thì tuần đó Vinh chỉ nói là "chưa nhận được", không nói thiếu; bảng thống kê để trống ô đó; tuần đó không tính vào [dấu hiệu cần theo dõi](risk-flags.md).
- Thầy cô đổi kế hoạch và một bài không còn nữa: ảnh đã nộp cho bài đó thành "chưa xếp được vào bài nào", thầy cô vẫn thấy.
- Bạn vào lớp sau không nợ bài đến hạn trước ngày vào.
- Muộn: sau thứ 7 23:59 (hoặc hạn riêng). Sau chủ nhật 20:00 vẫn lưu nhưng tính là chưa làm. Vinh không tự gia hạn.
- Ở "nháp": vẫn ghi nhận; 👍 và tin gửi gia đình là bản nháp; việc nhân viên nhờ thì làm thật.
- AI không đọc được một ảnh thì đọc lại một lần, vẫn không được thì giữ kết quả theo luật; không tải được thì như ảnh mờ. AI ngừng hẳn (hết tiền, mất kết nối) thì ảnh chờ tới 3 ngày, có AI lại là đọc. Phụ huynh có hai con cùng lớp gửi ở nhóm chính thì không ghi. Link không tự được tính là đã chấm.
- Kết quả dùng cho [thống kê tạm thời](friday-progress.md), [thống kê tuần](weekly-stats.md), [nhắc bài](nudges.md).

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `burstMinutes` | 2 | Gộp tin thành một lần nộp |
| `minConfidence` | 0.7 | Độ chắc tối thiểu khi đọc ảnh |
| `visionPages` | 20 | Số trang tối đa mỗi lần |
| `praiseNeat` / `neatConfidence` | true / 0.8 | Khen vở sạch (chỉ ở lớp được bật trả lời) |
