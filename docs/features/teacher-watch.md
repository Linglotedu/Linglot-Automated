# Theo dõi việc của giáo viên / Teacher checks (teacher-watch)

> Lớp học trên Zoom hoặc Google Meet: "link phòng học" là link zoom.us (kể cả tên miền con) hoặc meet.google.com; cả hai
> đều được nhận như nhau.

## Mục đích

Bot xem giáo viên (GV) đã làm các bước của mình quanh mỗi buổi học chưa, nhắc riêng GV khi còn kịp, báo ban quản lý
(BQL) khi đã sát giờ, và ghi lại việc làm muộn để BQL xem (chỉ ghi sự việc, không ghi số tiền; BQL quyết định).

Phần đã có: **link phòng học** (Quy trình giáo viên, bước 1), **báo cáo buổi học** (bước 3) và **Workbook** gửi kèm báo cáo
(bước 4), và **bảng tính lớp** (bước 7): sáng hôm sau bot xem GV đã ghi khối báo cáo và điểm danh chưa, và hỏi GV có muốn
bot điền giúp từ báo cáo không.

## Ai dùng

- GV của lớp: nhận tin nhắn riêng khi gần giờ học mà chưa có link phòng học trong nhóm chính, khi 2 giờ sau buổi học chưa có
  báo cáo buổi học (kèm mẫu báo cáo điền sẵn), và một tin khi báo cáo còn thiếu link record, Workbook hay có dòng bot
  chưa đọc được; sáng hôm sau, một tin hỏi có điền giúp bảng tính lớp từ báo cáo không khi bảng còn thiếu.
- BQL và quản trị viên: nhận cảnh báo (Telegram, e-mail, tin buổi sáng) khi 5 phút trước giờ học vẫn chưa có link, và
  xem các việc làm muộn.
- Không ai phải gõ lệnh: tính năng tự chạy.

## Khi nào chạy

- **Mỗi khi có tin nhắn trong nhóm chính của một lớp** (nhóm 1-1 với lớp 1-1): nếu tin có link phòng học (zoom.us), người gửi
  là nhân viên của lớp (GV, TA của lớp, hoặc BQL, quản trị, nhân viên, chuyên môn) và hôm đó lớp có buổi học chưa kết
  thúc, bot ghi "đã có link" cho buổi đầu tiên trong ngày chưa có link. Link do phụ huynh hay học sinh gửi không tính.
- **Mỗi phút**, với mỗi buổi học hôm nay (buổi đã hủy hoặc đã đổi giờ không còn trong danh sách):
  - **15 phút trước giờ học** (cài đặt `linkNudgeBeforeMin`): chưa có link → nhắn riêng GV một lần. Bot tắt lúc đó thì
    còn nhắn bù tới mốc 5 phút trước giờ học; quá mốc đó thì bỏ, không nhắn muộn.
  - **5 phút trước giờ học** (cài đặt `linkAlertBeforeMin`): vẫn chưa có link → cảnh báo BQL một lần. Còn làm bù tới 30
    phút sau giờ bắt đầu; quá nữa thì bỏ.
- Mỗi bước chỉ chạy một lần, kể cả khi bot khởi động lại giữa chừng. Buổi bị hủy trước giờ nhắc thì không có tin nào;
  buổi đổi sang giờ khác thì bot theo dõi giờ mới, giờ cũ không còn nhắc hay cảnh báo nữa.
- **Mỗi khi có tin nhắn trong nhóm chính của một lớp** do nhân viên của lớp gửi: nếu tin là báo cáo buổi học, bot ghi
  báo cáo cho buổi học mà tin đó nói tới, trong các buổi của lớp đã bắt đầu trước tin và chưa bị hủy:
  - tiêu đề có ngày ("21/12"): buổi của ngày đó trong vòng 48 giờ; ngày đó không có buổi nào thì không gắn vào buổi nào
    (ghi nhật ký). Có cả số buổi ("buổi học 5") thì số buổi chọn trong các buổi của ngày đó;
  - không có ngày mà có số buổi: buổi mang số đó trong vòng 48 giờ;
  - không có cả hai: buổi gần nhất đã bắt đầu trong vòng 24 giờ.
  Buổi đó đã có báo cáo thì tin mới là gửi lại hoặc sửa: bot giữ báo cáo đầu tiên, ghi nhật ký, và không gắn tin vào
  buổi nào khác.
  - Bot nhận ra báo cáo khi tin có tiêu đề "BÁO CÁO BUỔI HỌC" (hoặc "Báo cáo buổi dạy", "Lesson report"), hoặc có ít
    nhất 4 trong 5 mục của mẫu GV CHÍNH: sĩ số, nội dung, bài tập / dặn dò, record, buổi sau (tiếng Việt có dấu, không
    dấu hay tiếng Anh). Tin chỉ có 2 hoặc 3 mục thì bot hỏi phần đọc câu tự do (bậc nhanh) và chỉ tính là báo cáo khi
    phần đó chắc từ 70% trở lên; phần đó không trả lời thì không tính, và bot ghi vào nhật ký.
  - Bot đọc từ báo cáo: sĩ số (có mặt / tổng), học viên vắng, nội dung, bài tập, link record và passcode, buổi sau, và
    nhận xét cho từng học viên, có sao (⭐, ★, "4 sao") hay không. Dưới nhãn "Nhận xét" (hoặc "Comments"), mỗi dòng
    là một nhận xét: "- An: tiến bộ" là nhận xét cho An, dòng không nêu tên là nhận xét chung. Dòng không đọc được thì bot hỏi phần đọc câu tự do một lần cho
    các mục còn thiếu; dòng phần đó cũng không đọc được thì giữ lại để hỏi GV.
  - Buổi học được đánh dấu "đã học", giờ nhận báo cáo và link record được lưu.
  - **Workbook (bước 4):** báo cáo có nhắc Workbook ("workbook", "WB", "sách bài tập") hoặc có ảnh hay tệp đính kèm thì
    bot ghi bài Workbook của buổi đó, hạn theo thiết kế §2.2: buổi thứ 2 đến thứ 4 thì hạn 23:59 thứ 6 cùng tuần; buổi
    thứ 5 đến Chủ nhật thì hạn tối thứ 7 tuần sau (giờ `weekly-plan.saturdayDeadline`, mặc định 23:59).
  - **Một tin cho GV** khi báo cáo còn thiếu: link record, Workbook, hoặc dòng bot chưa đọc được. Mọi thứ thiếu nằm
    trong cùng một tin; không thiếu gì thì không nhắn.
  - Báo cáo do phụ huynh hay học sinh gửi không tính. Báo cáo cho ngày có buổi đã hủy không gắn vào buổi nào (ghi nhật
    ký).
- **Mỗi phút**, với mỗi buổi học của 3 ngày gần nhất đã kết thúc mà chưa có báo cáo:
  - **2 giờ sau khi buổi học kết thúc** (cài đặt `reportNudgeAfterMin`): nhắn riêng GV một lần, kèm mẫu báo cáo điền sẵn
    lớp, số buổi và ngày. Bot tắt lúc đó thì còn nhắn bù tới mốc 3 giờ; quá mốc đó thì bỏ.
  - **3 giờ sau khi buổi học kết thúc** (cài đặt `reportLateAfterMin`): vẫn chưa có báo cáo → bot ghi một sự việc cho GV
    "Điều 22: Gửi báo cáo buổi học muộn; Điều 19 b". Báo cáo đến sau đó thì giờ nhận được ghi thêm vào sự việc đó. Báo
    cáo đến đúng 2 giờ 59 phút sau buổi học vẫn là đúng hạn.
- **Mỗi sáng lúc `sheetCheckAt`** (mặc định 08:00; bot tắt lúc đó thì còn làm bù tới 4 giờ sau), với mỗi buổi học của
  ngày hôm trước đã có báo cáo (Quy trình giáo viên, bước 7, chỉ xem rồi hỏi, không tự ghi):
  - Bảng tính của lớp cần có (a) trong tab GV CHÍNH một khối báo cáo mà cột A có ngày của buổi (dd/mm), và (b) trong
    tab DANH SÁCH cột ngày của buổi có ít nhất một ô đã điền. Đủ cả hai thì bot không làm gì.
  - Thiếu một trong hai: bot nhắn riêng GV một lần, kể rõ còn thiếu gì và sẽ ghi đúng những gì (khối `BÁO CÁO BUỔI <số> –
    <dd/mm/yyyy>` ở cuối GV CHÍNH; "ok" cho học viên có mặt và "no" cho học viên vắng trong cột ngày của DANH SÁCH, chỉ
    ô còn trống). GV trả lời "ok" thì bot mới ghi, rồi nhắn lại GV những gì đã ghi. Không bao giờ tạo cột mới hay khối thứ
    hai; ô người đã điền được giữ nguyên.
  - DANH SÁCH chưa có cột ngày của buổi: bot không tạo cột, tin nhắn nói rõ thiếu cột và nhờ GV tự thêm (không cần trả
    lời "ok" nếu không có gì để ghi).
  - Tên vắng trong báo cáo không khớp chắc chắn học sinh nào của lớp, sĩ số trong báo cáo lệch với danh sách lớp, hoặc
    lớp có hai học sinh trùng tên: không điền cột điểm danh (nêu lý do, nhờ GV điền tay), để không ghi "có mặt" cho bạn
    vắng. Mỗi ô ghi đúng hàng của học sinh đó trong bảng tính.
  - Lớp chưa có liên kết bảng tính, hoặc bot không đọc được (không có khóa `GOOGLE_SA_JSON`, bảng không chia sẻ): không
    nhắn GV, chỉ một dòng trong tin buổi sáng cho BQL.
- **Link gửi sau mốc 5 phút trước giờ học**: bot ghi một sự việc cho GV của lớp "Điều 22: Gửi link Zoom muộn; Quy trình
  giáo viên 1", kèm giờ gửi và người gửi. Ghi một lần cho mỗi buổi.

## Theo quy định nào

- Quy trình giáo viên, bước 1: "Gửi link zoom trước 5 phút" (`docs/reference/quy-che-chuyen-mon-linglot.md`).
- Điều 22: "Gửi link Zoom muộn (sau mốc trước giờ học 5 phút)", lỗi của GV. Bot chỉ ghi sự việc, không ghi số tiền.
- Quy trình giáo viên, bước 3: "Gửi báo cáo buổi học trong vòng 3h sau dạy"; bước 4: "Gửi kèm bài tập Workbook khi gửi
  báo cáo buổi dạy". Điều 22: "Gửi báo cáo buổi học muộn (quá 3 giờ sau buổi dạy)"; Điều 19 b. Điều 6.2: báo cáo kèm
  Record.
- Thiết kế tính năng §3.5 và §1.7 (`docs/archive/2026-12-18-feature-architecture.md`).
- Gửi link cố định của lớp thay GV: chờ cô Hà trả lời F-8; trong lúc chờ, cài đặt này tắt và chỉ Tri đổi được.

## Lệnh

Không có.

## Tin nhắn mẫu

Mẫu nằm trong `packs/linglot/templates/teacher-watch/vi/` và `.../en/`. Ví dụ (tên lớp bịa):

- Nhắn riêng GV lúc 15 phút trước giờ học (`watch-link-nudge`), theo cài đặt `language.staff` (mặc định tiếng Việt, một
  dòng trống, rồi tiếng Anh):
  ```
  Lớp B2.2 học lúc 18:00 hôm nay (21/12) mà Linglot chưa thấy link phòng học trong nhóm chính của lớp. Thầy/cô gửi link phòng học vào nhóm giúp Linglot nhé.
  ```
  ```
  Class B2.2 has its lesson at 18:00 today (21/12) and Linglot has not seen a lesson link in the class's main group yet. Please post the lesson link in the group.
  ```
- Cảnh báo BQL lúc 5 phút trước giờ học (khóa `link-missing:<mã buổi>`):
  - Tiêu đề: "Lớp B2.2 chưa có link phòng học (18:00)" / "Class B2.2 has no lesson link (18:00)".
  - Nội dung: "Buổi học 18:00 hôm nay (21/12) của lớp B2.2 còn 5 phút nữa bắt đầu mà Linglot chưa thấy link phòng học nào
    trong nhóm chính của lớp. Hãy nhắc GV gửi link ngay, hoặc tự gửi link vào nhóm chính của lớp." / "Class B2.2's
    lesson at 18:00 today (21/12) starts in 5 minutes and Linglot has not seen a lesson link in the class's main group.
    Ask the GV to post the link now, or post it in the class's main group yourself."
  - Lớp không có nhóm chính, hoặc có hai nhóm chính: cảnh báo thêm lý do và cách sửa (ví dụ "Lớp B2.2 có 2 nhóm chính
    (…), nên bot không gửi gì vào nhóm của lớp này. Hãy xác nhận nhóm nào là nhóm chính trên bảng điều khiển; …").
- Nhắn riêng GV 2 giờ sau buổi học khi chưa có báo cáo (`watch-report-nudge`):
  ```
  Lớp B2.2 chưa có báo cáo buổi học 5 (21/12, 18:00) trong nhóm chính của lớp. Thầy/cô gửi báo cáo kèm bài Workbook giúp Linglot nhé; mẫu đã điền sẵn:

  BÁO CÁO BUỔI HỌC 5 – LỚP B2.2 – 21/12
  1. Sĩ số: …/… (vắng: …)
  2. Nội dung: …
  3. Bài tập / Dặn dò: …
  4. Record: … Passcode: …
  5. Buổi sau: …
  Nhận xét: (tên học viên ⭐⭐⭐⭐⭐ nhận xét)
  ```
  ```
  Class B2.2 has no lesson report yet for lesson 5 (21/12, 18:00) in the class's main group. Please post the report with the Workbook exercise; here is the form, filled in:

  LESSON REPORT 5 – CLASS B2.2 – 21/12
  1. Attendance: …/… (absent: …)
  2. Content: …
  3. Homework: …
  4. Recording: … Passcode: …
  5. Next lesson: …
  Comments: (student name ⭐⭐⭐⭐⭐ comment)
  ```
- Một tin cho GV khi báo cáo còn thiếu (`watch-report-missing`), mỗi buổi tối đa một tin:
  ```
  Linglot đã nhận báo cáo buổi học 5 (21/12) của lớp B2.2. Còn thiếu:
  - Link record của buổi học
  - Bài tập Workbook (ảnh chụp bài, hoặc ghi rõ phần Workbook đã giao trong báo cáo)
  - Dòng Linglot chưa đọc được: “abc xyz”
  Thầy/cô gửi bổ sung vào nhóm chính của lớp giúp Linglot nhé.
  ```
  ```
  Linglot received the report of lesson 5 (21/12) of class B2.2. Still missing:
  - The recording link of the lesson
  - The Workbook exercise (photos of the pages, or the Workbook pages named in the report)
  - A line Linglot could not read: “abc xyz”
  Please add them in the class's main group.
  ```
- Link cố định của lớp vào nhóm chính (`watch-link-fixed`, chỉ khi `postFixedLinkAtT5` bật và lớp có link phòng học), theo
  `language.family` (tiếng Việt):
  ```
  Link phòng học buổi học lớp B2.2 lúc 18:00 hôm nay: https://zoom.us/j/1112223334
  ```
  ```
  lesson link for class B2.2's lesson at 18:00 today: https://zoom.us/j/1112223334
  ```
  Khi đó cảnh báo BQL nói "Linglot đã gửi link cố định của lớp vào nhóm chính. Nếu GV dùng link khác, hãy nhắc GV gửi
  link đó vào nhóm." / "Linglot posted the class's fixed link to the main group. If the GV uses another link, ask the
  GV to post it in the group.", và bot ghi sự việc cho GV với ghi chú "bot đã làm thay".

### Hỏi điền bảng tính (`watch-sheet-offer`) / Sheet fill offer

```
Bảng tính lớp B2.2 chưa đủ phần của buổi học 7 (21/12):
- Khối báo cáo buổi 21/12 trong tab GV CHÍNH
- Điểm danh buổi 21/12 trong tab DANH SÁCH B2.2
Linglot điền giúp từ báo cáo trên Zalo nhé? Linglot sẽ ghi đúng những phần sau, không tạo cột hay khối nào khác:
- Thêm khối mới ở cuối tab GV CHÍNH: ...
- Cột 21/12 của tab DANH SÁCH B2.2 (điểm danh, chỉ ô còn trống): ...
Thầy/cô trả lời "ok" để Linglot ghi, hoặc tự điền vào bảng tính.
```
```
The sheet of class B2.2 is missing parts of lesson 7 (21/12):
...
Reply "ok" and Linglot writes it, or fill in the sheet yourself.
```

Sau khi ghi, tin `watch-sheet-filled` / `watch-sheet-filled` liệt kê đã ghi gì, giữ nguyên gì và tên vắng không khớp.

## Duyệt

Việc ghi bảng tính (`watch.fillSheet`) cần GV của lớp trả lời "ok" cho tin hỏi, ở mọi chế độ; không ai khác duyệt thay và
không có lệnh gõ tay. Ngoài ra không có. Tin nhắn riêng và cảnh báo là việc theo dõi; tin vào nhóm chính chỉ có khi Tri bật `postFixedLinkAtT5`.

## Chế độ

- **Nháp (shadow, mặc định):** tin nhắn riêng cho GV và link cố định chỉ thành bản nháp (xem ở Bảng điều khiển); không
  cảnh báo BQL (cảnh báo đi tới Telegram và e-mail). Bot vẫn ghi "đã có link", báo cáo buổi học, bài Workbook và các sự
  việc làm muộn, đánh dấu "(nháp)", để so với thực tế trong tuần chạy thử.
- **Cần duyệt (confirm) và Tự động (auto):** như nhau: nhắn GV, cảnh báo BQL, ghi sự việc (không đánh dấu nháp).
  Bảng tính: chỉ là bản nháp câu hỏi, không ai được hỏi và bảng tính không bị ghi.
- **Tắt:** không làm gì.

## Có thể sai ở đâu

- **GV gửi link vào nhóm khác** (nhóm riêng, nhóm GV): không tính; bot chỉ đọc nhóm chính của lớp.
- **Lớp có hai nhóm chính:** link gửi ở nhóm nào cũng tính; bot không gửi gì vào nhóm nào và cảnh báo nói rõ lý do.
- **Lớp chưa có GV:** không nhắn ai lúc 15 phút trước giờ học, cảnh báo BQL vẫn có; với báo cáo, không nhắc ai và không
  ghi sự việc báo cáo muộn.
- **Cùng lớp có hai buổi trong một ngày:** link tính cho buổi chưa kết thúc sớm nhất chưa có link.
- **Bot tắt qua mốc nhắc:** bước đó bị bỏ, không nhắn muộn.
- **Báo cáo không theo mẫu:** bot đọc được tiêu đề và các mục có nhãn (có hoặc không có số thứ tự, có hoặc không có
  dấu hai chấm). Dòng không có nhãn thì hỏi phần đọc câu tự do; ngoài bản phát hành (máy phát triển) phần đó không có
  câu lệnh mẫu nên luôn bị bỏ qua, và dòng đó được hỏi GV.
- **Ảnh Workbook gửi thành tin riêng** sau báo cáo: chưa tính; chỉ ảnh hay tệp đi cùng tin báo cáo mới tính là Workbook.
- **Hai báo cáo cho một buổi** (gửi lại hoặc sửa): chỉ báo cáo đầu tiên được ghi; tin sau không gắn vào buổi nào khác,
  nên buổi trước đó chưa có báo cáo vẫn được nhắc và vẫn ghi sự việc nếu muộn.
- **Lớp học hằng ngày, báo cáo hôm trước gửi sau khi buổi hôm nay đã bắt đầu:** báo cáo có ngày trong tiêu đề thì gắn
  đúng buổi hôm trước. Không có ngày hay số buổi thì bot gắn vào buổi hôm nay, vì không có gì để phân biệt.
- **GV tự điền bảng tính sau khi bot đã hỏi:** trước khi ghi, bot đọc lại; khối đã có thì không thêm lần hai, ô đã có
  chữ thì giữ nguyên.
- **Google chưa trả lời lúc ghi:** bot nói với GV là chưa ghi được và tự thử lại sau.
- **Buổi học ngay sau nửa đêm:** mốc 15 phút trước rơi vào hôm trước nên chưa được nhắc.

## Tắt

Đặt chế độ của "teacher-watch" về "tắt" ở mục Tính năng của Bảng điều khiển. Khi tắt, bot không nhắn GV, không cảnh
báo và không ghi link, báo cáo hay sự việc mới; những gì đã ghi vẫn giữ.

## Cài đặt

Phạm vi `teacher-watch` (mặc định trong `packs/linglot/config/defaults.yaml`; mỗi giá trị đặt riêng được cho từng lớp):

- `linkNudgeBeforeMin` 15: số phút trước giờ học nhắn riêng GV.
- `linkAlertBeforeMin` 5: số phút trước giờ học cảnh báo BQL; link gửi sau mốc này là muộn.
- `postFixedLinkAtT5` tắt: gửi link phòng học cố định của lớp vào nhóm chính lúc cảnh báo. Chỉ xem (chỉ Tri đổi được) cho
  tới khi cô Hà trả lời F-8.
- `reportNudgeAfterMin` 120: số phút sau khi buổi học kết thúc nhắn riêng GV khi chưa có báo cáo.
- `reportLateAfterMin` 180: số phút sau khi buổi học kết thúc thì báo cáo tính là muộn.
- `sheetCheckAt` "08:00": giờ kiểm tra bảng tính lớp mỗi sáng (cho buổi học hôm trước).

Các giá trị có nhãn hiện ở Bảng điều khiển, mục Cài đặt, "Sửa cài đặt".
