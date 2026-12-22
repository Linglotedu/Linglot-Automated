# Nhắc việc giáo viên / Teacher reminders (teacher-watch)

## Mục đích

Vinh nhắc giáo viên những việc quanh mỗi buổi học và cuối tuần, **trong nhóm giáo viên của lớp**, gắn thẻ người phụ trách. Việc nào
nhờ giáo viên (kể cả do tính năng khác nhờ) cũng được theo dõi một cách: đã thấy tin chưa, đã làm chưa, quá lâu thì báo nhóm vận hành.

## Ai dùng

- Giáo viên chính và trợ giảng: nhận tin trong nhóm "GV <lớp>"; lớp chưa có nhóm đó thì giáo viên chính nhận tin riêng.
- Nhóm vận hành: được báo khi đã nhắc hai lần mà chưa xong, hoặc lớp không có ai để nhắn.
- Ban quản lý: xem việc muộn đã ghi (chỉ sự việc, không có tiền), qua [sổ việc muộn](lapses-ledger.md).

## Khi nào chạy

| Việc | Khi nào | Gắn thẻ |
|---|---|---|
| Chưa có link phòng học (Zoom, Meet) trong nhóm chính | 5 phút trước giờ học | giáo viên chính |
| Chưa có báo cáo buổi học | 1 giờ sau khi học xong | giáo viên chính |
| Báo cáo chưa có link record | 5 phút sau báo cáo | giáo viên chính |
| Báo cáo ghi sai ngày hoặc số buổi | khi báo cáo lên | giáo viên chính |
| File lớp chưa có báo cáo hoặc điểm danh | 08:00 hôm sau | giáo viên chính |
| Còn bài chưa chấm (bài tóm tắt; Workbook khi Vinh không chấm lớp đó) | thứ 7, 21:30 | trợ giảng, không có thì giáo viên chính |

**Nhắc lại**: sau 1 giờ người được nhờ chưa thả tim hay trả lời thì hỏi đã nhận tin chưa; sau 8 giờ việc chưa xong thì nhắc lại; thêm
2 giờ vẫn chưa thì báo nhóm vận hành một lần. Từ 22:30 đến 7:00 không nhắc lại (tin đầu tiên vẫn đi đúng giờ). Nhiều việc của một người
gộp một tin; trước khi nhắc lại Vinh xem lại việc đã xong chưa. Link phòng học chỉ nhắc một lần.

**Báo cáo buổi học** được nhận ra theo tiêu đề "BÁO CÁO BUỔI HỌC" hoặc các mục quen thuộc (sĩ số, nội dung, bài tập, record, buổi sau)
và gắn vào buổi theo ngày hay số buổi; không chắc thì hỏi lại. Nội dung báo cáo được lưu cho các tính năng khác.

**Ghi lại cho ban quản lý**: link gửi sau mốc 5 phút trước giờ học; báo cáo quá 3 giờ sau buổi học.

## Theo quy định nào

BS-1 (§6, §11, §12, §13, §14). Việc muộn theo Điều 22, Điều 19 b, Quy trình giáo viên 1, 3, 7.

## Lệnh

Không có. Tính năng tự chạy.

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/teacher-watch/` (`watch-link-nudge`, `watch-link-late`, `watch-report-nudge`, `watch-recording`,
`watch-report-heading`, `watch-sheet`, `watch-marking`, `watch-seen`, `watch-again`, `watch-escalate`). Ví dụ:

> Cô Lan ơi, em chưa thấy báo cáo buổi học hôm nay của lớp B1.9 trên nhóm chính. Cô gửi giúp để phụ huynh nắm được bài nhé.

Chưa biết là cô hay thầy thì gọi "Cô (Thầy) Lan".

## Duyệt

Không có: tin chỉ vào nhóm giáo viên và nhóm vận hành. Tính năng chỉ đọc file lớp, không ghi.

## Chế độ

Bắt đầu ở "nháp": tin là bản nháp, không mở việc để nhắc lại; link, báo cáo và việc muộn vẫn được ghi kèm "(nháp)". "Cần duyệt" và
"tự động" như nhau.

## Có thể sai ở đâu

- **Bot tắt lúc giáo viên gửi link hay báo cáo**: có thể nhắc thừa một lần, nên tin nói "em chưa thấy".
- **Lớp không có đúng một nhóm chính đã xác nhận**: không thấy link hay báo cáo, nên không nhắc và không ghi việc muộn.
- **Bot tắt qua giờ nhắc**: link bỏ sau 30 phút; báo cáo và record nhắc bù trong 24 giờ.
- **Đang "dừng gửi"**: tin còn chờ thì chưa tính giờ nhắc lại.
- **File lớp không đọc được**: một dòng trong tin buổi sáng, không nhắn giáo viên.

## Tắt

Đặt chế độ của "teacher-watch" về "tắt" ở mục Tính năng. Việc do tính năng khác nhờ giáo viên cũng không được nhắc lại.

## Cài đặt

Phạm vi `teacher-watch`, đặt riêng được cho từng lớp: `linkAlertBeforeMin` 5, `reportNudgeAfterMin` 60, `reportLateAfterMin` 180,
`recordingWaitMin` 5, `markingAt` thứ 7 21:30, `sheetCheckAt` 08:00, `seenAfterMin` 60, `remindAfterMin` 480, `escalateAfterMin` 120,
`quietFrom` 22:30, `quietUntil` 07:00.

Cho người viết mã: tính năng nào nhờ giáo viên thì gọi `tellTeachers(ctx, { …, task })`; `task.text` là cụm ngắn bắt đầu bằng động từ
và có tên lớp; gọi `teacherTasks.done(key)` ngay khi thấy việc đã xong.
