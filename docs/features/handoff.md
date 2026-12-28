# Chuyển tin gia đình cho thầy cô / Family messages to the teachers (handoff)

Điều Vinh không biết thì chuyển đúng người, rồi gửi lại gia đình câu trả lời nguyên văn. Chuyện học vào nhóm giáo viên của lớp; học phí, đổi lớp, khiếu nại vào nhóm điều hành; thiếu nhóm mới nhắn riêng.

Quy định: Điều 3.3, 9.3, 12.4; BS-1 §2, §5; BS-2, BS-3.

## Khi nào chạy

- Gia đình báo nghỉ, xin phép: báo ngay; hôm đó lớp không có buổi học thì Vinh nói thêm điều này. Cùng một câu trong 3 ngày chỉ báo một lần.
- Xin gia hạn, thắc mắc, hỏi: hỏi thầy cô sau 5 phút (`qa.pgAnswerAfterMinutes`; đang hay sắp vào học, hoặc là lời phàn nàn, thì báo ngay). Các tin trong lúc đó gộp làm một; nhắn tiếp khi câu trước chưa ai trả lời thì thành một dòng “nhắn thêm”. Thầy cô trả lời ngay trong nhóm em trước đó thì không hỏi nữa.
- Câu hỏi Vinh bỏ sót, 120 phút làm việc chưa ai trả lời: chuyển giáo viên, trợ giảng.
- Câu đã chuyển cho thầy cô mà chưa ai trả lời: sau 120 phút làm việc hỏi ban quản lý, sau 180 phút nhắc giáo viên chính (tag tên; không nhắc từ 22:30 đến 07:00), mỗi bên một lần.
- Vào nhóm của gia đình Vinh chỉ gửi lời thầy cô trả lời; lớp được bật trả lời (`qa.answers`) thì gửi thêm một câu chờ.
- Nhắc lại ai xin nghỉ ngay trước giờ học: [late-students](late-students.md).

## Lệnh

- Trả lời ngay dưới tin Vinh chuyển (người được hỏi, giáo viên của lớp, ban quản lý).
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
| `escalateAfterMinutes` | 120 | Vẫn chưa thì hỏi ban quản lý |
| `remindAfterMinutes` | 180 | Vẫn chưa thì nhắc giáo viên chính |
| `contextMessages` | 10 | Số tin trước gửi kèm |
