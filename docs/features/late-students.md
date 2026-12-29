# Nhắc học sinh vắng, vào muộn / Late and absent students (late-students)

Giáo viên nhắn em nào vắng hoặc vào muộn, Vinh nhắn vào nhóm riêng của em kèm link học hôm nay. Vinh đọc nhóm GV LINGLOT ONLINE (không tự nhắn vào đó) và nhóm giáo viên của lớp. Điểm danh từ Zoom: [zoom-attendance](zoom-attendance.md).

Quy định: BS-1 §6, §12.

## Khi nào chạy

- Tin báo được tính từ 15 phút trước giờ học đến hết giờ; tin cũ hơn 20 phút bị bỏ qua.
- Em được nhắn một lần mỗi buổi. 10 phút không trả lời hay vào lớp thì báo nhóm giáo viên một lần.
- 15 phút trước giờ học: báo nhóm giáo viên những bạn đã xin nghỉ. Buổi nào [teacher-watch](teacher-watch.md) nhắc giáo viên thì tên các bạn nằm trong lời nhắc đó.

## Lưu ý

- Chỉ đọc khi đang có giờ học. AI hiểu câu nói (không cần từ khóa, không cần mã lớp), còn em nào thì đối chiếu với danh sách lớp. AI lỗi thì không nhắn em nào; tin của gia đình thì chuyển thầy cô.
- Em vắng có phép, gia đình đã báo nghỉ, hoặc đang tạm dừng thì không nhắn. Cần nhóm riêng đã xác nhận, gia đình đang bật.
- Tên trùng hoặc không thấy: hỏi nhóm giáo viên; trả lời họ tên đầy đủ trong 30 phút.
- Người báo trong GV LINGLOT ONLINE chưa có vai trò nhân viên: hỏi nhóm giáo viên trước, không nhắn em.
- Link lấy từ giáo viên gửi hôm nay, không có thì link cố định của lớp. Chưa có link: hỏi giáo viên, không nhắn em, kể cả khi link đến sau.
- Giáo viên báo em đã vào, hoặc em nói sẽ vào thì dừng. Lý do của gia đình được báo giáo viên, kể cả khi trả lời sau lúc Vinh đã báo là chưa ai trả lời.
- Ở "cần duyệt", ban quản lý được hỏi trước mỗi tin.

## Cài đặt

Đặt riêng được cho từng lớp.

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `startsBeforeMin` | 15 | Tính tin báo từ trước giờ học |
| `silenceMin` | 10 | Chờ em trả lời |
| `maxAgeMin` | 20 | Bỏ tin cũ hơn |
| `excusedBeforeMin` | 15 | Báo bạn xin nghỉ; 0 là không báo |
