# Em vắng và kèm bù / Absent students and make-up lessons (make-up)

## Mục đích

Em nghỉ 2 buổi liền thì cần kèm bù, nhưng số buổi do cô Hà hoặc cô Hiền chốt. Vinh thấy trước, hỏi nhóm vận hành, có lệnh mới giao giáo
viên và nhắc đến khi dạy xong. Em vắng được gửi lại bài của buổi đó. Em nghỉ ốm lâu thì Vinh hỏi giáo viên em đi học lại chưa.

A student who missed two lessons in a row needs a make-up lesson, and the management decides how many. Vinh notices, asks the operations
group, gives the task to the teachers only on their order, and reminds them until the lessons are given. An absent student is sent the
lesson. When an illness goes on, he asks the teachers whether the student is back.

## Ai dùng

- Ban quản lý: được hỏi trong nhóm vận hành, chốt số buổi.
- Giáo viên của lớp: nhận việc, được nhắc và báo đã kèm trong nhóm giáo viên.
- Em vắng và gia đình: nhận bài của buổi đó trong nhóm riêng đã bật.

## Khi nào chạy

- **08:30 mỗi ngày (`checkAt`):** xem ai nghỉ 2 buổi liền trong 14 ngày gần nhất. Vắng được tính theo báo cáo buổi học, tab DANH SÁCH
  của file lớp, hoặc tin gia đình khi buổi đó chưa có báo cáo. Nghỉ 1 buổi không bao giờ hỏi. Mỗi đợt nghỉ hỏi một lần; nghỉ tiếp
  buổi thứ 3 cũng không hỏi lại, đủ thêm 2 buổi nữa mới hỏi. Nội dung từng buổi lấy từ báo cáo, không có thì từ tab GV CHÍNH.
- **Có lệnh:** giao ngay vào nhóm giáo viên. Chưa có lệnh thì nhóm giáo viên không thấy gì.
- **08:00 (`remindAt`):** nhắc các buổi kèm chưa dạy vào thứ 2, và 3 ngày sau lần nhắc gần nhất (bỏ qua chủ nhật).
- **09:00 hôm sau buổi học (`lessonAt`):** gửi em vắng link record, nội dung, bài về nhà. Chưa có record thì chờ; đến ngày thứ 3 vẫn chưa
  có thì gửi phần đã có. Em đang nghỉ ốm thì không gửi phần bài về nhà.
- **Em báo ốm đã 7 ngày, và cứ 7 ngày (`backEveryDays`):** hỏi nhóm giáo viên em đi học lại chưa.

## Theo quy định nào

BS-1 (§12 "Kèm bù", gửi record cho em vắng; §14 em báo ốm).

## Lệnh

| Câu gõ (tiếng Việt / English) | Ai | Ghi chú |
|---|---|---|
| "Khôi kèm 1 buổi", "kèm bù 2 buổi cho Khôi lớp B1.9", hoặc chỉ "1 buổi" khi có đúng một bạn đang chờ / "Khôi gets 1 make-up lesson" (`makeup.order`) | ban quản lý | chốt một lần |
| "Khôi không kèm" / "no make-up lessons for Khôi" (`makeup.order`) | ban quản lý | |
| "đã kèm Khôi buổi 12", "kèm đủ rồi" / "make-up for Khôi done" (`makeup.done`) | giáo viên của lớp, ban quản lý | trong nhóm giáo viên không cần gắn thẻ; nói hai lần vẫn là một buổi |
| "Khôi đi học lại rồi" | giáo viên của lớp | trong nhóm giáo viên, khi Vinh đã hỏi; Vinh nhắc bài lại từ hôm đó |
| "còn bạn nào chưa kèm bù không" (`makeup.list`) | nhân viên, lớp mình | chỉ xem, hỏi bằng lời thường |

## Tin nhắn mẫu

Nhóm vận hành (`ask`):

> Lớp B1.9: bạn Trần Gia Hân nghỉ 2 buổi liền rồi ạ:
> - buổi 11 (22/12): Unit 5, câu điều kiện loại 1
> - buổi 12 (25/12): chưa thấy ghi nội dung
>
> Em đề xuất kèm bù 1 buổi. Cô Hà, cô Hiền chốt số buổi giúp em nhé, cô nhắn "Hân kèm 1 buổi" hoặc "Hân không kèm" là được ạ.

Nhóm giáo viên (`give`, `remind`, `back`):

> Cô Lan ơi, trung tâm duyệt kèm bù 1 buổi cho bạn Trần Gia Hân lớp B1.9 ạ. Nội dung bạn nghỉ: … Cô xếp lịch kèm giúp em nhé, kèm xong buổi
> nào cô nhắn một câu "đã kèm Hân" là em ghi lại ạ.
>
> Cô Lan ơi, lớp B1.9 có Trần Gia Hân (nghỉ từ 14/12) em đang tạm thôi nhắc bài ạ. Bạn đi học lại chưa cô? …

Nhóm riêng của em vắng (`lesson`):

> Hân ơi, buổi học ngày 22/12 em vắng nên thầy gửi lại để em xem nhé.
> Record: https://zoom.us/rec/share/AbC123
> Nội dung: Unit 5, câu điều kiện loại 1
> Bài về nhà: Workbook trang 40

## Duyệt

Giao kèm bù chỉ chạy khi ban quản lý nói số buổi. Các tin khác không cần duyệt. Nhóm riêng phải đã được bật.

## Chế độ

Bắt đầu ở "nháp" (shadow): mọi tin là bản nháp và không có gì được ghi, nên khi bật thật Vinh sẽ hỏi lại các trường hợp còn mới.

## Có thể sai ở đâu

- Tên trong báo cáo hay file không rõ là bạn nào (hai bạn trùng tên): không tính là vắng.
- Tab DANH SÁCH: cột của buổi tìm theo ngày, ngày để trống thì theo hàng "Thứ tự buổi". Vắng là "no", ô đánh dấu bỏ trống (FALSE) của buổi đã học, hoặc "vắng", "nghỉ", "v", "kp", "cp". Ô trống của buổi chưa học không phải vắng; "x", "p" hay màu ô mỗi file dùng một kiểu nên Vinh bỏ qua.
- Một buổi không ai báo gì thì không nối hai buổi vắng hai bên: Vinh không đoán.
- Không đọc được file lớp: dùng báo cáo trên Zalo, ghi vào nhật ký.

## Tắt

Đặt chế độ của "make-up" về "tắt" ở mục Tính năng của Bảng điều khiển. Các việc đã ghi vẫn còn.

## Cài đặt

Phạm vi `make-up`, ghi đè được theo lớp:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `absences` | 2 | nghỉ liền bấy nhiêu buổi thì hỏi; đề xuất 1 buổi kèm cho mỗi bấy nhiêu buổi nghỉ |
| `checkAt` | 08:30 | giờ xem điểm danh |
| `remindAt` / `remindEveryDays` | 08:00 / 3 | giờ nhắc buổi kèm chưa dạy, và số ngày giữa hai lần nhắc |
| `lessonAt` | 09:00 | giờ gửi bài cho em vắng, từ hôm sau |
| `backEveryDays` | 7 | nghỉ ốm bao nhiêu ngày thì hỏi giáo viên, và hỏi lại sau bấy nhiêu ngày |
