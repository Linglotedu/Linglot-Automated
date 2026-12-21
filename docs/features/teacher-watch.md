# Nhắc việc giáo viên / Teacher reminders (teacher-watch)

> "Link phòng học" là link zoom.us (kể cả tên miền con) hoặc meet.google.com.

## Mục đích

Vinh nhắc giáo viên những việc quanh mỗi buổi học và cuối tuần, **trong nhóm giáo viên của lớp**, gắn thẻ người phụ trách. Việc
nào nhờ giáo viên cũng được theo dõi theo một cách chung: đã thấy tin chưa, đã làm chưa, quá lâu thì báo nhóm vận hành.

## Ai dùng

- Giáo viên chính và trợ giảng: nhận tin trong nhóm "GV <lớp>". Lớp chưa có nhóm đó thì giáo viên chính nhận tin riêng.
- Nhóm vận hành: được báo khi đã nhắc hai lần mà việc chưa xong, hoặc khi lớp không có ai để nhắn.
- Ban quản lý: xem các việc muộn đã ghi lại (chỉ ghi sự việc, không ghi số tiền).

## Khi nào chạy

| Việc | Khi nào | Ai được gắn thẻ |
|---|---|---|
| Chưa có link phòng học trong nhóm chính | 5 phút trước giờ học (`linkAlertBeforeMin`) | Giáo viên chính |
| Chưa có báo cáo buổi học | 1 giờ sau khi học xong (`reportNudgeAfterMin`) | Giáo viên chính |
| Báo cáo chưa có link record | 5 phút sau báo cáo (`recordingWaitMin`), sau khi đọc cả các tin gửi riêng trước và sau | Giáo viên chính |
| Báo cáo ghi sai ngày hoặc sai số buổi | Ngay khi báo cáo lên nhóm | Giáo viên chính |
| File lớp chưa có báo cáo hoặc điểm danh | 8 giờ sáng hôm sau (`sheetCheckAt`) | Giáo viên chính |
| Còn bài chưa chấm | 21:30 thứ 7 (`markingAt`) | Trợ giảng; lớp không có trợ giảng thì giáo viên chính |

**Nhắc lại**, cho mọi việc nhờ giáo viên, kể cả việc do tính năng khác nhờ:

1. Sau **1 giờ** (`seenAfterMin`) người được nhờ chưa thả tim hay trả lời: hỏi đã nhận được tin chưa. Một cái tim hoặc một câu bất
   kỳ của người đó trong nhóm là đủ; người khác thì phải thả tim hoặc trả lời đúng tin đó.
2. Sau **8 giờ** (`remindAfterMin`) việc chưa xong: nhắc lại, dù đã thả tim.
3. Thêm **2 giờ** (`escalateAfterMin`) vẫn chưa xong: báo nhóm vận hành một lần, rồi thôi.

- Từ **22:30 đến 7:00** (`quietFrom`, `quietUntil`) không nhắc lại gì; việc đến hạn trong đêm dồn vào 7:00. Tin **đầu tiên** vẫn đi
  đúng giờ: lớp học 20:00 xong lúc 21:45 thì 22:45 nhắc báo cáo, 7:00 nhắc lại, 9:00 báo nhóm vận hành.
- Nhiều việc đến hạn cùng lúc của một người thì gộp một tin. Ngay trước khi nhắc lại, bot xem lại việc đã xong chưa.
- Link phòng học chỉ nhắc một lần: đã vào học thì nhắc lại không còn ích gì.
- Bài chưa chấm và báo cáo sai ngày chỉ hỏi đã thấy tin chưa, vì bot không tự biết đã chấm trên web hay chưa, hoặc ai đếm đúng số
  buổi.
- Tính năng khác có thể xin nhịp riêng (ví dụ mỗi giờ một lần); khi đó lặp nguyên văn tin, cũng nghỉ ban đêm.

**Bot hiểu báo cáo thế nào**

- Chỉ tính tin của nhân viên của lớp trong nhóm chính. Có tiêu đề "BÁO CÁO BUỔI HỌC", hoặc ít nhất 4 trong 5 mục (sĩ số, nội dung,
  bài tập, record, buổi sau). Có 2 hoặc 3 mục thì hỏi phần đọc câu tự do, chắc từ 70% mới tính.
- Báo cáo thuộc buổi có ngày ghi ở tiêu đề (trong 14 ngày), không có ngày thì theo số buổi (48 giờ), không có cả hai thì buổi gần nhất
  trong 24 giờ. Tiêu đề không khớp buổi nào, hoặc là tiêu đề cũ của buổi đã có báo cáo khác, thì tính cho buổi gần nhất và hỏi lại.
- Số buổi chỉ được so khi lớp có ngày bắt đầu. Lớp đếm số buổi theo cách khác thì chỉ hỏi một lần: buổi sau lệch đúng bằng buổi
  trước thì thôi.
- Link record: link zoom.us/rec/…, hoặc link Drive, YouTube, OneDrive… đi cùng chữ "record", "ghi hình", "xem lại", hoặc gửi một mình.
  Link khác không tính.
- Sĩ số, nội dung, bài tập, học sinh vắng và nhận xét trong báo cáo được lưu cho các tính năng khác. Báo cáo không tạo bài tập:
  bài tập lấy từ kế hoạch tuần.

**Bài chưa chấm** là: tuần này có bài viết tóm tắt mà còn học sinh chưa có điểm; hoặc Vinh không chấm Workbook của lớp (tính năng chấm chưa bật, hoặc trình độ chưa đạt bộ chấm thử) và có Workbook đã nộp
mà chưa có điểm. Không có bài như vậy thì không nhắc.

**Ghi lại cho ban quản lý:** link gửi sau mốc 5 phút trước giờ học; báo cáo quá **3 giờ** sau buổi học (`reportLateAfterMin`).

## Theo quy định nào

BS-1 (§6, §11, §12, §13, §14). Việc muộn ghi theo Điều 22, Điều 19 b, Quy trình giáo viên 1, 3, 7.

## Lệnh

Không có. Tính năng tự chạy.

## Tin nhắn mẫu

Mẫu nằm trong `packs/linglot/templates/teacher-watch/`. "Cô (Thầy) Lan" và "thầy (cô)" dùng khi chưa ai nói là cô hay thầy; biết rồi thì
gọi "Cô Lan" và "cô".

| Mẫu | Tiếng Việt | English |
|---|---|---|
| `watch-link-nudge` | Cô Lan ơi, lớp B1.9 học lúc 20:00 hôm nay mà em chưa thấy link phòng học trên nhóm chính. Cô gửi link giúp em nhé. | Class B1.9 has its lesson at 20:00 today and I have not seen the lesson link yet. |
| `watch-link-late` (chỉ khi lúc 5 phút trước chưa nhắc) | Cô Lan ơi, link phòng học lớp B1.9 hôm nay gửi hơi sát giờ ạ. Lần sau cô gửi trước giờ học ít nhất 5 phút giúp em nhé. | The lesson link came a little late today. |
| `watch-report-nudge` | Cô Lan ơi, em chưa thấy báo cáo buổi học hôm nay của lớp B1.9 trên nhóm chính. Cô gửi giúp để phụ huynh nắm được bài nhé. | I have not seen the report of the lesson today. |
| `watch-recording` | Cô Lan ơi, em chưa thấy link record trong báo cáo buổi học hôm nay của lớp B1.9. Cô bổ sung giúp để các em vắng xem lại nhé. | I do not see a recording link in the report. |
| `watch-report-heading` | Cô Lan ơi, báo cáo lớp B1.9 vừa gửi ghi ngày 21/12, mà theo lịch em có thì là ngày 22/12. Cô xem lại giúp em nhé. | The report says the date 21/12, but the calendar I have says 22/12. |
| `watch-sheet` | Cô Lan ơi, trong file lớp B1.9 em chưa thấy báo cáo (tab GV CHÍNH) của buổi học hôm qua. Cô điền giúp em nhé. | In the class file I do not see the report of the lesson yesterday. |
| `watch-marking` | Cô (Thầy) Mai ơi, đang thiếu một số bài chưa chấm, thầy (cô) chấm ngay để thống kê kịp thời vào tối chủ nhật. | Some work is still unmarked. |
| `watch-seen` | Cô Lan ơi, cô đã nhận được tin nhắn chưa ạ? | Did you get the message? |
| `watch-again` | Cô Lan ơi, em nhắc lại việc này với ạ: gửi báo cáo buổi học ngày 22/12 lớp B1.9 lên nhóm chính. Cô làm sớm giúp em nhé. | I am asking again about this: … |
| `watch-escalate` (nhóm vận hành) | Lớp B1.9: em đã nhắc cô Lan hai lần mà chưa thấy xong: … Em báo để mọi người nắm ạ. | I asked cô Lan twice and it does not look done: … |

## Duyệt

Không có: mọi tin chỉ đi vào nhóm giáo viên và nhóm vận hành. Tính năng này chỉ đọc file lớp, không ghi.

## Chế độ

- **Nháp (shadow, mặc định):** mọi tin chỉ thành bản nháp và không mở việc nào để nhắc lại. Link, báo cáo và việc muộn vẫn được ghi,
  đánh dấu "(nháp)".
- **Cần duyệt (confirm) và Tự động (auto):** như nhau: nhắn và nhắc lại như trên.
- **Tắt:** không làm gì. Việc do tính năng khác nhờ giáo viên cũng không được nhắc lại.

## Có thể sai ở đâu

- **Bot tắt lúc giáo viên gửi link hay báo cáo:** bot có thể không thấy tin đó và nhắc thừa một lần. Vì vậy tin nói "em chưa thấy".
- **Lớp không có đúng một nhóm chính đã xác nhận:** bot không thấy link hay báo cáo, nên không nhắc và không ghi việc muộn.
- **Bot tắt qua giờ nhắc:** link bỏ sau 30 phút từ giờ học; báo cáo và record còn nhắc bù trong 24 giờ, đến đêm thì chờ 7:00.
- **Đang "dừng gửi":** tin nhờ còn nằm chờ thì chưa tính giờ nhắc lại.
- **Không biết tim thả lúc bot tắt:** tệ nhất là thừa một câu hỏi lịch sự.
- **File lớp không có cột theo ngày trong DANH SÁCH:** bot không kết luận gì về điểm danh. Bảng không đọc được: một dòng trong tin
  buổi sáng cho ban quản lý, không nhắn giáo viên.
- **Giáo viên đổi lớp:** nhắc lại đi tới giáo viên chính mới.

## Tắt

Đặt chế độ của "teacher-watch" về "tắt" ở mục Tính năng của Bảng điều khiển. Những gì đã ghi vẫn giữ.

## Cài đặt

Phạm vi `teacher-watch` (mặc định trong `packs/linglot/config/defaults.yaml`; đặt riêng được cho từng lớp, sửa ở mục Cài đặt):
`linkAlertBeforeMin` 5, `reportNudgeAfterMin` 60, `reportLateAfterMin` 180, `recordingWaitMin` 5, `markingAt` thứ 7 21:30,
`sheetCheckAt` 08:00, `seenAfterMin` 60, `remindAfterMin` 480, `escalateAfterMin` 120, `quietFrom` 22:30, `quietUntil` 07:00.

Đã bỏ: tin 15 phút trước giờ học, gửi link cố định thay giáo viên (`postFixedLinkAtT5`), mẫu báo cáo điền sẵn, đề nghị điền hộ bảng
tính, và bài Workbook tạo từ báo cáo.

## For developers

Any feature asks a teacher for something with `tellTeachers(ctx, { …, task })`; this feature alone follows it up (`follow-up.ts`). Give
`task.text` a short phrase that starts with a verb and names the class: it is put in "em nhắc lại việc này với ạ: …" and in the note
to the operations group. With `task.every` (minutes) the text is sent again as it stands, at that pace, until `teacherTasks.done(key)`;
nobody is told then, so the feature does it itself. Call `done(key)` as soon as the work is seen.
