---
kind: core
---
Thêm cơ sở dữ liệu SQLite cho bot, cách cập nhật cấu trúc dữ liệu theo từng bước (chỉ thêm, không xóa hay đổi tên), và bộ kiểm tra tự động chặn các thay đổi làm mất dữ liệu.
Lý do: mọi tính năng sau này cần lưu dữ liệu an toàn, và bản cập nhật không được phép làm hỏng dữ liệu đang chạy. Thêm thư viện better-sqlite3 để làm việc này.
