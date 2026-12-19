---
kind: feature
---
"Theo dõi việc của giáo viên" (vẫn ở chế độ thử) nay xem cả bảng tính lớp (Quy trình giáo viên, bước 7). Mỗi sáng lúc
08:00, với mỗi buổi học hôm trước đã có báo cáo, bot kiểm tra tab GV CHÍNH đã có khối báo cáo của buổi và tab DANH SÁCH
đã có điểm danh ở cột ngày của buổi chưa. Còn thiếu thì bot nhắn riêng GV một lần, kể rõ thiếu gì và sẽ ghi đúng những gì;
chỉ khi GV trả lời "ok" bot mới ghi: thêm khối báo cáo ở cuối GV CHÍNH (nếu chưa có) và điền "ok" hay "no" vào cột ngày đã
có của DANH SÁCH, chỉ ô còn trống. Bot không bao giờ tạo cột mới hay khối thứ hai, và không ghi tên vắng không khớp chắc chắn
học sinh nào (chỉ nêu tên cho GV). Lớp chưa có bảng tính hoặc bot không đọc được thì GV không nhận tin nào, chỉ có một dòng
trong tin buổi sáng của ban quản lý. Ở chế độ thử, tin hỏi chỉ là bản nháp và bảng tính không bị ghi.
<!-- en -->
"Teacher checks" (still in trial mode) now also checks the class sheet (teacher process step 7). Each morning at 08:00, for
each lesson of the day before that has a report, the bot checks that the GV CHÍNH tab has the lesson's report block and
that the DANH SÁCH tab has attendance in the lesson's date column. When something is missing the GV gets one direct
message saying what is missing and exactly what the bot would write; only when the GV replies "ok" does the bot write: it
appends the report block at the end of GV CHÍNH (if there is none) and fills "ok" or "no" into the existing date column of
DANH SÁCH, empty cells only. The bot never creates a column or a second block, and does not write an absent name that
surely matches no student (it names it to the GV). A class with no spreadsheet, or one the bot cannot read, gets the GV no
message, only one line in the management's morning digest. In trial mode the offer is only a draft and the sheet is never
written.
