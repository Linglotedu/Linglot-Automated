---
kind: feature
---
Chấm bài workbook: đo độ chính xác và chấm thử theo trình độ. Mỗi lần giáo viên sửa khác Vinh được ghi lại; ban quản lý và
chuyên môn hỏi "Chấm bài có chính xác không?" thì Vinh trả lời theo từng trình độ: 4 tuần qua giáo viên giữ nguyên bao nhiêu
phần trăm số câu Vinh chấm, bao nhiêu phần trăm số bài điểm lệch không quá 0,25 (chuyên môn của một trình độ chỉ thấy trình độ
đó); sáng thứ 2 tin buổi sáng có mục "Chấm bài" với các số này. Một trình độ chỉ **chấm thử** cho đến khi bộ chấm thử của trình
độ đó (khoảng 30 trang thầy cô đã tự chấm) khớp ít nhất 95 % số câu trên ít nhất 30 trang: ở mức "cần duyệt" các lớp của trình
độ đó vẫn được chấm nhưng giáo viên và gia đình không nhận gì, và "B2.2 chấm xong chưa?" nói vì sao. Lệnh mới trên máy PC
`grading-eval --folder <thư mục>` chạy bộ chấm thử bằng AI thật của máy (tính vào phần ngân sách chấm bài), in kết quả từng trình
độ và ghi lại cho bot dùng; chỉ in số, không giữ ảnh, tên hay chữ học sinh viết. Khi một trình độ đạt ngưỡng §5.1 (câu ≥ 97 %,
điểm ≥ 95 %, đủ 4 tuần) ban quản lý được báo một lần; giáo viên vẫn duyệt mọi lượt bài. Bạn giáo viên tự chấm trong tuần (khi
Giai đoạn 4 điền) không có trong lượt duyệt và được so với điểm giáo viên nhập. Thêm mô phỏng `simulate --phase 3` (hai lớp,
hai tuần) và hướng dẫn "Giai đoạn 3: chấm bài". Lưu ý: kênh Zalo chưa gửi được ảnh, nên chưa bật "cần duyệt" cho chấm bài trên
máy thật.
<!-- en -->
Workbook grading: accuracy and a trial per level. Every time a GV decides differently from Vinh it is recorded; the
management and heads of level asking "Chấm bài có chính xác không?" get, per level, the share of Vinh's item verdicts the GV
kept over four weeks and the share of scores within 0.25 (a head of one level sees only that level); on Monday the morning
message has a "Chấm bài" section with these numbers. A level stays a **trial** until its eval set (about 30 pages the
teachers graded by hand) agrees on at least 95 % of items over at least 30 pages: at "needs approval" its classes are still
graded but the GV and families get nothing, and "B2.2 chấm xong chưa?" says why. A new command on the PC,
`grading-eval --folder <path>`, grades the eval set with the machine's real AI (charged to the grading share), prints each
level's result and records it for the bot; it prints numbers only and keeps no photo, name or answer. When a level first
reaches the §5.1 gate (items ≥ 97 %, scores ≥ 95 %, four full weeks) the management is told once; the GV still approves every
batch. The student the GV grades by hand each week (once Phase 4 fills it in) is left out of the batch and compared with the
GV's own score. Adds the `simulate --phase 3` run (two classes, two weeks) and the guides' "Phase 3: grading" section. Note:
the Zalo channel cannot send images yet, so grading must not be moved to "needs approval" on the real machine. No new package.
