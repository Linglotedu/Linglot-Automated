# Bài kiểm tra giữa kỳ và cuối kỳ / Midterm and final tests (test-cycles)

## Mục đích

Mỗi khóa có một bài kiểm tra giữa kỳ và một bài cuối kỳ (Quy trình giáo viên 6, Điều 8, 18). Vinh biết bài nào rơi vào buổi
nào từ lịch học, báo giáo viên trước để chuẩn bị, nhắc nhập điểm nếu còn thiếu, và cuối khóa ghi cho ban quản lý một dòng:
đã kiểm tra mấy lần, điểm và nhận xét nhập đủ chưa. Đó là sự việc mà Điều 8.3 và 18 dựa vào; không bao giờ có số tiền.

Each course has a midterm and a final (Quy trình giáo viên 6, Điều 8, 18). Vinh finds which session each falls on from the
timetable, tells the teacher ahead, reminds about missing scores, and at the end of the course gives the management one
line: tests held, scores and comments entered or not. That is the fact Điều 8.3 and 18 rely on; never an amount.

## Ai dùng

Giáo viên (GV) của lớp nhận tin riêng; ban quản lý (BQL) nhận dòng cuối khóa trong nhóm điều hành; trợ giảng, chuyên môn và
BQL hỏi được. Gia đình không nhận gì.

## Khi nào chạy

Độ dài khóa lấy từ `cycleLength` của lớp (thường 20 hoặc 26 buổi). Giữa kỳ ở buổi `midtermAt` (mặc định 0 = giữa khóa, làm
tròn lên: buổi 13 của 26, buổi 10 của 20); cuối kỳ ở buổi cuối. Buổi nghỉ làm số buổi dịch đi như lịch học vẫn đếm.

- Trước bài kiểm tra 2 buổi (`tellBefore`), 60 phút trước giờ học buổi đó (`tellMinutesBefore`): tin riêng cho GV, ví dụ
  “Buổi 8 lớp B2.2: còn 2 buổi nữa đến bài kiểm tra giữa kỳ”. Máy tắt qua giờ học đó thì bỏ qua, không gửi muộn.
- 3 ngày sau bài kiểm tra (`remindAfterDays`), lúc 09:00 (`remindAt`): nếu còn học viên chưa có điểm kiểm tra, GV nhận một
  lời nhắc kèm tên các bạn còn thiếu. Gửi một lần cho mỗi bài; đủ điểm thì không gửi.
- 7 ngày sau bài cuối (`reportAfterDays`), lúc 09:00: một dòng cho BQL trong nhóm điều hành, và khóa được ghi lại một lần.

Điểm kiểm tra là điểm loại “kiểm tra” (`test`) nhập trong tuần của bài hoặc tuần sau; nhận xét là lời ghi kèm điểm.

## Theo quy định nào

Điều 8.2, Quy trình giáo viên 6, Điều 18 (xem `_source` trong `defaults.yaml`).

## Lệnh

| Câu gõ (tiếng Việt / English) | Ai | Ghi chú |
|---|---|---|
| “B2.2 khi nào thi giữa kỳ”, “lịch thi cuối kỳ lớp B2.2” / “when is the midterm for B2.2” (`tests.status`, chỉ xem, đoán khi gõ sai) | GV, TA (lớp mình), chuyên môn, BQL | Buổi thứ mấy, ngày nào, đã có điểm của bao nhiêu bạn |
| “lớp nào chưa nhập điểm thi” / “which classes have not entered test scores” (`tests.status`, `onlyMissing`) | như trên | Chỉ lớp còn thiếu, kèm tên |

## Tin nhắn mẫu

Tin riêng cho GV (`language.staff`), `before`: “Buổi 8 lớp B2.2: còn 2 buổi nữa đến bài kiểm tra giữa kỳ (buổi 10, ngày
05/01). Anh/chị chuẩn bị đề và báo học viên giúp em nhé.” / “Session 8 of B2.2: 2 sessions to go until the midterm test
(session 10, on 05/01). Please prepare the paper and tell the students.”

Tin riêng cho GV, `scores-missing`: “Bài kiểm tra giữa kỳ lớp B2.2 (buổi 10, ngày 05/01) mới có điểm của 14/15 học viên.
Còn thiếu: Phạm Minh Hiền. …” / “The midterm test of B2.2 (session 10, on 05/01) has scores for 14 of 15 students so far.
Missing: …”.

Nhóm điều hành, `cycle-line`: “Hết khóa 1 lớp B2.2: đã kiểm tra 2/2 lần, 15 học viên, đủ điểm và nhận xét (Điều 8, 18): …” /
“End of course 1 for B2.2: 2 of 2 tests held, 15 students, scores and comments complete …”.

## Duyệt

Không cần: mọi tin chỉ gửi nội bộ (GV hoặc nhóm điều hành). Các lệnh chỉ đọc.

## Chế độ

Bắt đầu ở “nháp” (shadow): các tin chỉ là bản nháp và khóa không được ghi lại. Ở “tự động” (auto): như trên.

## Có thể sai ở đâu

- Lớp chưa có GV: không báo được (ghi “failed” trong sổ bước); dòng cuối khóa vẫn gửi cho BQL.
- Buổi kiểm tra chưa có trong lịch (lịch chưa tạo đến đó): không báo trước, câu hỏi “khi nào thi” trả lời “chưa có trong lịch”.
- Chưa có nhóm điều hành được ghim: dòng cuối khóa không gửi được; khóa vẫn được ghi.
- Học viên rời lớp không tính vào số điểm cần có.
- Điểm nhập sau hơn một tuần: vẫn đúng khi hỏi, nhưng lời nhắc đã qua.

## Tắt

Đặt chế độ của “test-cycles” về “tắt” ở mục Tính năng của Bảng điều khiển. Các khóa đã ghi vẫn còn.

## Cài đặt

Phạm vi `test-cycles` (ghi đè được theo lớp):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `midtermAt` | 0 | buổi giữa kỳ; 0 = giữa khóa, làm tròn lên |
| `tellBefore` | 2 | báo GV trước bài kiểm tra mấy buổi |
| `tellMinutesBefore` | 60 | báo trước giờ học đó bao nhiêu phút |
| `remindAfterDays` | 3 | nhắc nhập điểm sau bài kiểm tra mấy ngày |
| `remindAt` | 09:00 | giờ nhắc nhập điểm và gửi dòng cuối khóa |
| `reportAfterDays` | 7 | dòng cuối khóa cho BQL sau bài cuối mấy ngày |
