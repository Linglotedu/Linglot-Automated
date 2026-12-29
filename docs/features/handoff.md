# Chuyển tin gia đình cho thầy cô / Family messages to the teachers (handoff)

Điều Vinh không biết thì chuyển đúng người, rồi gửi lại gia đình câu trả lời nguyên văn. Chuyện học vào nhóm giáo viên của lớp; học phí, đổi lớp, khiếu nại vào nhóm điều hành; thiếu nhóm mới nhắn riêng.

Quy định: Điều 3.3, 9.3, 12.4; BS-1 §2, §5; BS-2, BS-3.

## Khi nào chạy

- Gia đình báo nghỉ, xin phép: báo ngay; hôm đó lớp không có buổi học thì Vinh nói thêm điều này. Cùng một câu trong 3 ngày chỉ báo một lần.
- Xin gia hạn, thắc mắc, hỏi: hỏi thầy cô sau 5 phút (`qa.pgAnswerAfterMinutes`; đang hay sắp vào học, hoặc là lời phàn nàn, thì báo ngay). Các tin trong lúc đó gộp làm một; nhắn tiếp khi câu trước chưa ai trả lời thì thành một dòng “nhắn thêm”. Thầy cô trả lời ngay trong nhóm em trước đó thì không hỏi nữa.
- Câu hỏi Vinh bỏ sót, 120 phút làm việc chưa ai trả lời: chuyển giáo viên, trợ giảng.
- Câu đã chuyển cho thầy cô mà 180 phút làm việc chưa ai trả lời: nhắc giáo viên chính một lần (tag tên), gộp các câu của lớp vào một tin; ngoài giờ yên lặng và ngày nghỉ, cách tin gần nhất vào nhóm ít nhất 1 giờ (BS-8). Thêm 120 phút vẫn chưa ai trả lời thì hỏi ban quản lý một lần, gộp mọi lớp vào một tin; lớp chưa có ai để nhắc thì hỏi luôn lúc tới hạn nhắc.
- Vào nhóm của gia đình Vinh chỉ gửi lời thầy cô trả lời; lớp được bật trả lời (`qa.answers`) thì gửi thêm một câu chờ.
- Nhắc lại ai xin nghỉ ngay trước giờ học: [late-students](late-students.md).

## Lệnh

- Trả lời ngay dưới tin Vinh chuyển (người được hỏi, giáo viên của lớp, ban quản lý). Việc đã xong, không cần trả lời thì báo vậy ("bạn ấy nộp rồi", the matter is settled): Vinh không gửi gì cho gia đình và thôi nhắc.
- "nhắn gia đình Phạm Minh Hiền lớp B2.2: tuần này con làm bài tốt" (tell the family of … : …): giáo viên, trợ giảng của lớp, ban quản lý. Vinh viết thành tin trọn câu, đọc lại đúng tin đó, đồng ý thì gửi y như vậy.
- "tin phụ huynh nào chưa được trả lời?" (unanswered messages): nhân viên.
- "bạn An lớp chị ốm nghỉ tối nay" (An is ill tonight): giáo viên, trợ giảng của lớp, ban quản lý.

## Lưu ý

- Con ốm: thôi nhắc bài đến khi báo đi học lại. Nộp muộn có lý do chính đáng: cho đến 19:30 thứ 7, thả 👍, báo thầy cô. Chỉ hứa sẽ nộp: không báo ai.
- Vinh không cho nghỉ, không gia hạn ngoài lý do chính đáng, không nói học phí.
- Lớp được bật trả lời: câu hỏi khớp một điều [Vinh nhớ](notebook.md) thì trả lời luôn.
- Chỉ theo dõi giờ tin có dạng câu hỏi hoặc xin nghỉ (nhận theo từ khóa); khi AI ngừng, tin như vậy vào nhóm giáo viên sau vài phút như thường. Giờ làm việc theo giáo viên lớp (mặc định 06:00–23:30).
- Gia đình bị tắt nhắn: không gửi, Vinh báo người trả lời.
- Trả lời thẳng trong nhóm cũng tính. Ở "nháp" không tạm dừng nhắc bài.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `watchAfterMinutes` | 120 | Chưa ai trả lời thì chuyển giáo viên |
| `remindAfterMinutes` | 180 | Chuyển rồi vẫn chưa thì nhắc giáo viên chính |
| `escalateAfterMinutes` | 120 | Nhắc rồi vẫn chưa thì hỏi ban quản lý |
| `contextMessages` | 10 | Số tin trước gửi kèm |
