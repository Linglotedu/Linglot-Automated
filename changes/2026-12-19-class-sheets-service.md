---
kind: internal
---
Thêm phần nền để bot ghi vào bảng tính của từng lớp (Google Sheets) một cách an toàn. Bot chỉ ghi vào những khối do
chính bot tạo (nhận ra nhờ dòng tiêu đề, ví dụ "KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)"), khối mới luôn nằm dưới dòng
cuối cùng đang dùng; bot không bao giờ xóa, đổi thứ tự hay chèn dòng vào giữa. Ô nào thầy cô đã sửa sau khi bot ghi
thì bot giữ nguyên chữ của thầy cô và ghi lại chỗ khác nhau để báo. Điểm điểm danh chỉ được ghi vào cột ngày đã có sẵn;
bot không tự tạo cột. Điểm số được ghi dạng số (định dạng 0.0#) nên không bao giờ thành ngày tháng; khi đọc ô cũ đã bị
đổi thành ngày (ví dụ 09/05 thay cho 9.5) bot đọc lại đúng điểm. Khi tính năng còn ở chế độ nháp, bot chỉ lưu bản nháp
và không đụng vào bảng tính. Nếu Google lỗi, bot xếp hàng và tự thử lại; chờ quá một ngày thì báo một lần cho mỗi lớp.
Chưa có tính năng nào dùng đến, nên cô và các thầy cô chưa thấy gì thay đổi.
<!-- en -->
Groundwork for the bot to write safely to each class's Google spreadsheet. The bot writes only into blocks it created
(recognised by their header row, e.g. "KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)"), and a new block always goes below the
last used row; it never deletes, reorders or inserts rows between others. A cell a teacher changed after the bot wrote
it keeps the teacher's value, and the difference is recorded to be reported. Attendance goes only into a date column
that already exists; the bot never creates a column. Scores are written as numbers (format 0.0#), so they never turn
into dates, and old cells that Sheets turned into dates (9 May for 9.5) are read back as the score. While a feature is in
shadow mode the bot only stores a draft and does not touch the sheet. When Google fails, the write is queued and retried;
after more than a day of waiting the bot raises one alert per class. No feature uses this yet, so nobody sees a change.
