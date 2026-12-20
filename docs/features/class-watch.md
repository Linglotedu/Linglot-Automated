# Lượt chấm tay và học viên mới / Hand-graded turn and new students (class-watch)

## Mục đích

Hai việc của giáo viên mà quy chế yêu cầu theo tuần và theo ngày: mỗi tuần tự chấm bài thay trợ giảng cho một học viên,
luân phiên (Điều 7.4), và kèm sát học viên mới trong 2 tuần đầu (Điều 7.5, 12.3). Vinh chọn học viên cho lượt chấm,
báo giáo viên, và mỗi tối tóm tắt tình hình học viên mới.

Two duties the rules give the teacher: grading one student a week by hand, in turn (Điều 7.4), and following new students
closely for their first two weeks (Điều 7.5, 12.3). Vinh picks the student, tells the teacher, and sums up new students
each evening.

## Ai dùng

Giáo viên (GV) của lớp nhận tin riêng; trợ giảng, chuyên môn và ban quản lý (BQL) hỏi được. Gia đình không nhận gì.

## Khi nào chạy

- Thứ 2, 08:00 đến 12:00 (`rotation`): mỗi lớp có buổi học trong tuần, GV nhận tên học viên lượt tuần này. Máy tắt cả
  khung giờ thì bỏ qua (tin buổi sáng nêu tên), không gửi muộn.
- Khi Vinh chấm xong bài của học viên đó: bài được giữ ra khỏi lượt duyệt, GV chấm tay.
- Khi GV hoặc trợ giảng nhập điểm cho học viên đó: lượt tuần này tính là xong.
- Khi tuần khóa (Chủ nhật 21:00): lượt chưa xong thì ghi một việc cho BQL (Chương VI, loại `rotation-missed`), trừ khi học
  viên không nộp bài đúng hạn trong tuần.
- Mỗi tối 20:00 đến 22:00 (`newStudents`): một tin cho mỗi GV có học viên mới (vào lớp sau danh sách đầu tiên, trong 14
  ngày); ngày không có học viên mới thì không gửi.

## Theo quy định nào

Điều 7.4, Điều 7.5, Điều 12.3; ghi nhận việc chưa làm theo Chương VI (không bao giờ ghi số tiền).

Cách chọn học viên: bạn ít lượt nhất trước (không bạn nào hai lượt trước khi cả lớp đủ một lượt); trong đó bạn mới (14
ngày đầu) trước, rồi bạn có lượt gần nhất lâu nhất, rồi theo thứ tự danh sách lớp. Bạn đang tạm dừng nhắc bài thì bỏ qua.

## Lệnh

| Câu gõ (tiếng Việt / English) | Ai | Ghi chú |
|---|---|---|
| “tuần này chị chấm bài bạn nào”, “lượt chấm tay lớp B2.2” / “whose work do I grade this week” (`rotation.who`, chỉ xem, đoán khi gõ sai) | GV, TA (lớp mình), chuyên môn, BQL | |
| “đã chấm Minh rồi”, “chị chấm Minh rồi” / “I graded Minh” (`rotation.done`) | GV của lớp, BQL | Vinh đọc lại, chờ “đúng” |
| “lớp chị có bạn mới nào không”, “học viên mới lớp B2.2” / “new students in B2.2” (`newstudents.list`, chỉ xem, đoán khi gõ sai) | GV, TA (lớp mình), chuyên môn, BQL | |

## Tin nhắn mẫu

Tin riêng cho GV (`language.staff`), `rotation`: “Tuần này (21/12) anh/chị chấm tay bài của Đỗ Đức Minh lớp B2.2 nhé
(Điều 7.4, mỗi tuần một bạn theo lượt). Bài của bạn ấy Vinh không đưa vào lượt duyệt. Chấm xong anh/chị nhập điểm, ví dụ
“Workbook B2.2: Minh 8”, hoặc nhắn “đã chấm Minh rồi”.” / “This week (21/12) please grade Đỗ Đức Minh's work in B2.2 by
hand …”.

Tin riêng cho GV, `new-students`: “Học viên mới (2 tuần đầu, Điều 7.5) hôm nay:
- Vũ Bảo Ngọc (vào lớp 22/12, ngày thứ 3): đã nộp 1 lần bài; gia đình đã nhắn trong nhóm riêng; đi học buổi 22/12” /
“New students (first two weeks, Điều 7.5) today: …”.

## Duyệt

`rotation.done`: Vinh đọc lại và chờ người nói “đúng”. Các tin khác chỉ gửi nội bộ, không cần duyệt.

## Chế độ

Bắt đầu ở “nháp” (shadow): tin chỉ là bản nháp, không lưu lượt chấm nào (bài của học viên không bị giữ khỏi lượt duyệt),
không ghi việc cho BQL. Ở “tự động” (auto): như trên.

## Có thể sai ở đâu

- Lớp chưa có GV: không báo lượt (ghi “failed” trong sổ bước).
- Tuần nghỉ (không có buổi học): không có lượt.
- Lớp không còn học viên đang học, chưa tạm dừng: không chọn ai.
- Học viên nộp muộn hoặc không nộp: tuần khóa không ghi việc cho GV.
- Học viên chưa có nhóm riêng đã xác nhận: tin học viên mới ghi rõ, vẫn gửi.

## Tắt

Đặt chế độ của “class-watch” về “tắt” ở mục Tính năng của Bảng điều khiển. Lượt đã lưu vẫn còn; khi tắt, bài của học viên
lượt không bị giữ khỏi lượt duyệt nữa và tuần khóa không ghi việc cho BQL.

## Cài đặt

Phạm vi `class-watch` (ghi đè được theo lớp):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `rotation.weekday` / `rotation.at` / `rotation.until` | 1 / 08:00 / 12:00 | ngày và khung giờ báo lượt chấm tay |
| `rotation.newDays` | 14 | học viên mới được chọn trước trong bấy nhiêu ngày |
| `rotation.lapse` | true | tuần khóa chưa xong lượt thì ghi việc cho BQL |
| `newStudents.days` / `newStudents.at` / `newStudents.until` | 14 / 20:00 / 22:00 | theo dõi học viên mới bao lâu, khung giờ gửi |
