---
kind: feature
---
Chấm bài workbook: mỗi bài chấm có thêm một nhận xét ngắn (một, hai câu) bằng giọng giáo viên của lớp ("cô/em"), chỉ nói về
những câu em làm sai và một việc nên làm tiếp; bài đúng hết thì chỉ khen. Máy kiểm tra nhận xét trước khi dùng: nhắc câu
không sai, số hay chữ không có trong bài, tên người, lời khen chê khả năng hay so sánh với bạn khác thì dùng nhận xét mẫu
"Điểm: 8,5. Em xem lại các câu cô đánh dấu nhé." Trang bài được vẽ lại với dấu đỏ: ✓ cạnh câu đúng, đáp án cạnh câu sai, "?"
cạnh câu chưa chắc (chỉ bản cho giáo viên), điểm ở góc trên và nhận xét ở cuối trang. Cài đặt mới `grading.commentVoice`
(giọng giáo viên hay giọng Vinh). Bản phát hành có thêm một phông chữ mở đủ dấu tiếng Việt (DejaVu Sans Bold, đã cắt gọn,
kèm giấy phép) để máy nào cũng vẽ chữ giống nhau. Chưa có gì gửi cho học sinh: giáo viên nhận và duyệt lượt bài ở bước sau.
<!-- en -->
Workbook grading: each grading now carries a short comment (one or two sentences) in the class teacher's voice ("cô/em"),
about the items the student got wrong and one next step; a perfect page gets praise only. The comment is checked in code
first: naming an item that is not wrong, a number or quoted word not in the work, a name, words about ability or a
comparison with others all mean the template comment is used instead ("Score: 8.5. Please look again at the items your
teacher marked."). Graded pages are drawn again with red marks: ✓ beside right items, the key beside wrong ones, "?" beside
unsure ones (teacher's copy only), the score top-right and the comment at the bottom. New setting `grading.commentVoice`
(the teacher's voice or Vinh's). The release now carries an open font with full Vietnamese diacritics (DejaVu Sans Bold,
cut down, with its licence) so the marks draw the same on every machine; no new package. Nothing is sent to students
yet: the teacher receives and approves the batch in a later step.
