---
kind: fix
---
Sửa tính năng "Chuyển tin gia đình cho thầy cô": khi phụ huynh nói con đã nộp, xin gia hạn hay hỏi điều Vinh không có dữ
liệu, Vinh đã trả lời một câu và báo thầy cô ngay; trước đây 2 giờ sau Vinh vẫn coi tin đó là chưa ai trả lời, nên báo thầy
cô lần thứ hai (một mã #H mới) và nhắn gia đình thêm một câu chờ. Nay câu Vinh đã trả lời được tính là đã trả lời, nên mỗi tin
chỉ được chuyển một lần. Lỗi được bài mô phỏng một tháng của Giai đoạn 2 tìm ra.
<!-- en -->
Fixes "Family messages to the teachers": when a parent says the work was handed in, asks for more time or asks something
Vinh has no records for, Vinh answers one line and tells the teacher at once; 2 hours later Vinh still counted the message
as unanswered, so the teacher was told a second time (a new #H code) and the family got an extra holding line. Vinh's own
answer now counts as an answer, so each message is handed on once. The Phase 2 month simulation found it.
