# Em vắng và kèm bù / Absent students and make-up lessons (make-up)

## Mục đích

Em nghỉ 2 buổi liền thì cần kèm bù; số buổi do ban quản lý chốt. Vinh thấy trước, hỏi nhóm vận hành, có lệnh mới giao giáo viên
và nhắc đến khi dạy xong. Em vắng được gửi lại bài của buổi đó; em nghỉ ốm lâu thì Vinh hỏi giáo viên em đi học lại chưa.

A student who missed two lessons in a row needs a make-up lesson; the management decides how many. Vinh asks the operations group,
gives the task to the teachers on their order and reminds them until it is done. An absent student is sent the lesson.

## Ai dùng

- Ban quản lý: được hỏi trong nhóm vận hành, chốt số buổi.
- Giáo viên của lớp: nhận việc, được nhắc, báo đã kèm trong nhóm giáo viên.
- Em vắng và gia đình: nhận bài của buổi đó trong nhóm riêng đã bật.

## Khi nào chạy

- **08:30 (`checkAt`):** xem ai nghỉ 2 buổi liền trong 14 ngày (theo báo cáo buổi học, tab DANH SÁCH, hoặc tin gia đình). Mỗi đợt nghỉ
  hỏi một lần; nghỉ 1 buổi không hỏi.
- **Có lệnh của ban quản lý:** giao vào nhóm giáo viên. **08:00 (`remindAt`):** nhắc buổi kèm chưa dạy vào thứ 2 và 3 ngày một lần.
- **09:00 hôm sau buổi học (`lessonAt`):** gửi em vắng record, nội dung, bài về nhà (chờ record tối đa đến ngày thứ 3).
- **Em báo ốm đủ 7 ngày, rồi cứ 7 ngày (`backEveryDays`):** hỏi nhóm giáo viên em đi học lại chưa.

## Theo quy định nào

BS-1 (§12 kèm bù, gửi record cho em vắng; §14 em báo ốm).

## Lệnh

Nói bằng lời thường; Vinh hiểu theo ý.

| Ví dụ (tiếng Việt / English) | Ai |
|---|---|
| "Khôi kèm 1 buổi", "Khôi không kèm" / "Khôi gets 1 make-up lesson" (`makeup.order`) | ban quản lý |
| "đã kèm Khôi buổi 12" / "make-up for Khôi done" (`makeup.done`); nói hai lần vẫn là một buổi | giáo viên của lớp, ban quản lý |
| "Khôi đi học lại rồi" (khi Vinh đã hỏi) | giáo viên của lớp |
| "còn bạn nào chưa kèm bù không" (`makeup.list`, chỉ xem) | nhân viên, lớp mình |

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/make-up/` (`ask` vào nhóm vận hành; `give`, `remind`, `back` vào nhóm giáo viên; `lesson` vào nhóm
riêng). Ví dụ `ask`:

> Lớp B1.9: bạn Trần Gia Hân nghỉ 2 buổi liền rồi ạ: … Em đề xuất kèm bù 1 buổi. Cô chốt số buổi giúp em nhé, nhắn "Hân kèm 1 buổi"
> hoặc "Hân không kèm" là được ạ.

## Duyệt

Giao kèm bù chỉ chạy khi ban quản lý nói số buổi. Các tin khác không cần duyệt.

## Chế độ

Bắt đầu ở "nháp": mọi tin là bản nháp, không ghi gì, nên khi bật thật Vinh hỏi lại các trường hợp còn mới.

## Có thể sai ở đâu

- Tên không rõ là bạn nào (trùng tên): không tính là vắng.
- Tab DANH SÁCH: vắng là "no", ô đánh dấu bỏ trống của buổi đã học, "vắng", "nghỉ", "v", "kp", "cp". Kiểu đánh dấu khác ("x", màu ô)
  bị bỏ qua.
- Một buổi không ai báo gì thì không nối hai buổi vắng hai bên.
- Không đọc được file lớp: dùng báo cáo trên Zalo.

## Tắt

Đặt chế độ của "make-up" về "tắt" ở mục Tính năng. Các việc đã ghi vẫn còn.

## Cài đặt

Phạm vi `make-up`, ghi đè được theo lớp:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `absences` | 2 | nghỉ liền bấy nhiêu buổi thì hỏi; đề xuất 1 buổi kèm cho mỗi bấy nhiêu buổi |
| `checkAt` | 08:30 | giờ xem điểm danh |
| `remindAt` / `remindEveryDays` | 08:00 / 3 | giờ và nhịp nhắc buổi kèm chưa dạy |
| `lessonAt` | 09:00 | giờ gửi bài cho em vắng, từ hôm sau |
| `backEveryDays` | 7 | nghỉ ốm bao lâu thì hỏi, và hỏi lại sau bấy nhiêu ngày |
