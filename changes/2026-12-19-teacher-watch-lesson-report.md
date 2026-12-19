---
kind: feature
---
"Theo dõi việc của giáo viên" (vẫn ở chế độ thử) nay theo dõi cả báo cáo buổi học và bài Workbook. Bot nhận ra báo cáo
GV gửi vào nhóm chính của lớp (tiêu đề "BÁO CÁO BUỔI HỌC" hoặc các mục sĩ số, nội dung, bài tập, record, buổi sau; có
dấu, không dấu hay tiếng Anh) và đọc sĩ số, học viên vắng, nội dung, bài tập, link record và passcode, buổi sau, nhận
xét cho từng học viên (có sao hay không). Báo cáo gắn vào buổi có ngày hay số buổi ghi ở tiêu đề, nếu có; gửi lại hay
sửa báo cáo thì bot giữ bản đầu và không gắn sang buổi khác. 2 giờ sau buổi học chưa có báo cáo thì bot nhắn riêng GV một lần kèm mẫu báo cáo điền sẵn; 3 giờ sau vẫn
chưa có thì bot ghi lại cho GV ("Điều 22: Gửi báo cáo buổi học muộn"), chỉ là sự việc, không có số tiền. Báo cáo thiếu
link record, thiếu Workbook hay có dòng bot chưa đọc được thì GV nhận đúng một tin liệt kê tất cả. Workbook (nhắc trong
báo cáo hoặc ảnh gửi kèm) được ghi thành bài tập của tuần, hạn thứ 6 hoặc thứ 7 theo lịch học. Báo cáo do phụ huynh gửi
không tính, và bot khởi động lại không nhắn lần thứ hai. Ở chế độ thử, các tin cho GV chỉ là bản nháp.
<!-- en -->
"Teacher checks" (still in trial mode) now also watches the lesson report and the Workbook. The bot recognises the
GV's report in the class's main group (the heading "BÁO CÁO BUỔI HỌC" or the sections attendance, content, homework,
recording and next lesson; with or without diacritics, or in English) and reads the attendance, absent students,
content, homework, recording link and passcode, next lesson and the comment on each student (with
or without stars). A report goes to the lesson whose date or number its heading names, when it names one; a report
posted again or corrected keeps the first and is never moved to another lesson. With no report 2 hours after the lesson
the GV gets one direct message with the report form filled in; with still none after 3 hours the bot records it for
the GV ("Điều 22: late lesson report"), as a fact with no amount. A report without the recording link, without the
Workbook or with lines the bot could not read gets the GV exactly one message listing all of them. The Workbook (named
in the report or sent as photos with it) becomes the week's homework, due on Friday or Saturday by the timetable. A
report from a parent does not count, and a restart never sends a message twice. In trial mode the GV's messages are
only drafts.
