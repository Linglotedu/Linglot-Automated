---
kind: core
---
Thêm cơ sở dữ liệu SQLite cho bot, cách cập nhật cấu trúc dữ liệu theo từng bước (chỉ thêm, không xóa hay đổi tên), và bộ kiểm tra tự động chặn các thay đổi làm mất dữ liệu.
Lý do: mọi tính năng sau này cần lưu dữ liệu an toàn, và bản cập nhật không được phép làm hỏng dữ liệu đang chạy. Thêm thư viện better-sqlite3 để làm việc này.
<!-- en -->
Added an SQLite database for the bot, a step-by-step way to update the data structure (add only, never delete or rename), and an automatic check that blocks changes that would lose data.
Why: every later feature needs to store data safely, and an update must never damage the data in use. Added the better-sqlite3 library for this.
