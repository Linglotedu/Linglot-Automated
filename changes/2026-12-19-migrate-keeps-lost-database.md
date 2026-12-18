---
kind: core
---
Khi cơ sở dữ liệu của bot bị mất trên máy đã từng có, bản cập nhật lúc 03:00 không còn tạo một cơ sở dữ liệu mới rỗng
nữa. Bước cập nhật cơ sở dữ liệu từ chối, không đụng tới gì, bot chạy lại bản cũ (vẫn từ chối khởi động và báo động),
và trang Cập nhật ghi rõ cơ sở dữ liệu bị mất, cần báo Tri để khôi phục từ bản sao lưu. Bản mới không bị đánh dấu hỏng.
<!-- en -->
When the bot's database is missing on a computer that had one, the 03:00 update no longer makes a new empty database.
The database update step refuses and touches nothing, the bot runs the old version again (which still refuses to start
and alerts), and the Update page says the database is missing and to tell Tri to restore it from a backup. The new
version is not marked bad.
