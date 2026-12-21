# Giáo viên chấm tay mỗi tuần / Weekly hand marking (hand-marked)

## Mục đích

Quy chế yêu cầu mỗi tuần giáo viên tự làm việc của trợ giảng cho ít nhất một bạn trong lớp (theo sát, chấm bài thay trợ giảng) và
luân phiên các bạn qua các tuần (Điều 7.4). Vinh chọn bạn đó, báo cho giáo viên, không chấm Workbook của bạn đó, và ghi là xong
khi bài giáo viên chấm hoặc điểm của giáo viên đến.

The rules ask the teacher to do the assistant's work for at least one student a week (close follow-up, marking in the assistant's
place) and to go round the students (Điều 7.4). Vinh picks the student, tells the teacher, leaves that student's Workbook unmarked,
and notes it done when the teacher's marked pages or score arrive.

## Ai dùng

Nhóm giáo viên của lớp nhận tin, gắn thẻ giáo viên chính; lớp chưa có nhóm giáo viên được xác nhận thì tin đến riêng giáo viên
chính. Giáo viên của lớp và ban quản lý đổi được bạn được chọn. Gia đình không nhận gì.

## Khi nào chạy

- Thứ 2, 08:00 đến 12:00 (`weekday`, `at`, `until`): mỗi lớp có buổi học trong tuần được báo bạn tuần này (mặc định một bạn,
  `perWeek` đến hai). Máy tắt cả khung giờ thì bỏ qua, không báo muộn; tuần nghỉ thì không có lượt.
- Việc báo là một việc giao cho giáo viên (như mọi việc khác): chưa xong thì Vinh nhắc theo các bước thông thường của giáo viên
  (hỏi đã nhận được chưa, nhắc lại, báo nhóm vận hành).
- Bài Workbook của bạn được chọn trong tuần đó: Vinh không đọc, không chấm (mục chấm bài bỏ qua bài đó). Bài vẫn được ghi là đã nộp.
- Xong khi: giáo viên hoặc trợ giảng nhập điểm Workbook cho bạn đó; hoặc giáo viên gửi ảnh bài đã chấm vào nhóm riêng của bạn đó;
  hoặc giáo viên nói “chị chấm tay Minh xong rồi”. Xong hết thì Vinh thôi nhắc.
- Đổi người: giáo viên hoặc ban quản lý nói “tuần này chị chấm tay bạn Minh nhé”. Vinh ghi ngay, bỏ lượt cũ chưa xong, và báo lại
  một lần trong nhóm giáo viên (một việc mới được giao, việc cũ đóng).
- Khi tuần khóa (Chủ nhật 20:00): bạn nào chưa được chấm tay mà đã nộp bài đúng hạn thì ghi một việc cho ban quản lý (Chương VI,
  loại `rotation-missed`, không bao giờ tính tiền). Bạn không nộp gì thì không ghi.

## Theo quy định nào

Điều 7.4 (mỗi tuần ít nhất 01 học sinh, luân phiên qua các tuần), Điều 7.5 (học sinh mới được kèm sát nên được chọn trước);
Chương VI cho việc ghi nhận.

Cách chọn: bạn có ít lượt nhất trước (không ai có lượt thứ hai trước khi cả lớp đủ một lượt); trong đó bạn mới (14 ngày đầu,
`newDays`) trước, rồi bạn có lượt gần nhất lâu nhất, rồi theo thứ tự danh sách lớp. Bạn đang tạm dừng thì bỏ qua.

## Lệnh

| Câu nói (tiếng Việt / English) | Ai | Ghi chú |
|---|---|---|
| “tuần này chị chấm tay bài bạn nào”, “lượt chấm tay lớp B1.9” / “whose work do I mark by hand this week” (`handmarked.who`, chỉ đọc) | giáo viên, trợ giảng (lớp mình), chuyên môn, ban quản lý | Chưa chọn thì nói bạn sẽ được chọn |
| “tuần này chị chấm tay bài bạn Minh nhé”, “đổi bạn chấm tay lớp B1.9 sang An và Bình” / “this week I will mark Minh's work by hand” (`handmarked.set`) | giáo viên của lớp, ban quản lý | Ghi ngay, nói lại là đổi được; một hai bạn |
| “chị chấm tay bài Minh xong rồi” / “I finished marking Minh's work by hand” (`handmarked.done`) | giáo viên của lớp, ban quản lý | Ghi ngay |

Tên bạn không rõ hoặc trùng thì Vinh hỏi lại, không đổi gì; lớp chưa có danh sách học viên thì Vinh nói chưa biết bạn đó và nhớ lời
đã nói.

## Tin nhắn mẫu

Nhóm giáo viên, `announce`: “Cô Lan ơi, tuần này (21/12) lớp B1.9 cô tự chấm tay Workbook của Phạm Minh An nhé, mỗi tuần một bạn
theo lượt (Điều 7.4). Em không chấm bài của bạn ấy. Chấm xong cô gửi ảnh bài đã chấm vào nhóm riêng của bạn ấy, hoặc nhập điểm
cho em ghi nhé.” / “Cô Lan, this week (21/12) in B1.9 please mark the Workbook of Phạm Minh An by hand …”.

Khi đổi, `changed`: “Cô Lan ơi, lớp B1.9 tuần này (21/12) đổi lại: cô chấm tay Workbook của … nhé, thay cho bạn em báo lúc trước.”

## Duyệt

Không cần duyệt: tin chỉ đến giáo viên của lớp. Đổi người và báo xong là việc ghi nhận bên trong, nói lại là đổi được.

## Chế độ

Bắt đầu ở “nháp” (shadow): tin là bản nháp, không lưu lượt nào (Vinh vẫn chấm mọi bài), không nhắc, không ghi việc cho ban quản
lý. Ở “tự động” (auto): như trên.

## Có thể sai ở đâu

- Lớp chưa có giáo viên chính và chưa có nhóm giáo viên: không có ai để báo; Vinh nói với nhóm vận hành một lần.
- Lớp không còn bạn nào đang học, chưa tạm dừng: không chọn ai.
- Bài của bạn được chọn nộp trước khi Vinh báo (sớm hơn thứ 2 08:00): có thể đã được Vinh chấm; giáo viên nói “bài Minh để chị chấm
  tay” như mọi khi để Vinh bỏ bài đã chấm.
- Giáo viên nhập điểm Workbook cho bạn không được chọn thì không tính là xong.

## Tắt

Đặt chế độ của “hand-marked” về “tắt” ở mục Tính năng. Lượt đã lưu vẫn còn nhưng Vinh lại chấm mọi bài, không nhắc, không ghi việc.

## Cài đặt

Phạm vi `hand-marked` (đổi được theo lớp):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `perWeek` | 1 | số bạn giáo viên chấm tay mỗi tuần (1 đến 2) |
| `weekday` / `at` / `until` | 1 / 08:00 / 12:00 | ngày và khung giờ báo |
| `newDays` | 14 | bạn mới được chọn trước trong bấy nhiêu ngày đầu |
| `lapse` | false | bật lên thì tuần khóa mà chưa chấm tay được ghi vào danh sách việc trễ của giáo viên; quy chế không nói việc này có tính hay không, nên ban quản lý quyết |

## English summary

Each week the class's teacher marks one student's Workbook by hand (one by default, up to two with `perWeek`), in turn: nobody has a
second turn before everyone had one, new students first, paused students skipped. On Monday 08:00–12:00 Vinh tells the class's
teacher group, tagging the main teacher (the main teacher alone while the class has no confirmed teacher group), and opens a task, so
the usual teacher ladder follows. Grading leaves that student's Workbook of the week alone. It is done when the teacher or assistant
enters the student's Workbook score, or the teacher sends marked pages to that student's private group, or says so. The teacher or the
management changes the choice by saying so: it is noted at once, the earlier task closes and the group is told once more. A student
still unmarked when the week closes (and who did hand in on time) is one fact for the management (`rotation-missed`), never an
amount. Starts in `shadow`: drafts only, nothing stored, Vinh still marks everything.
