---
kind: core
---
Thêm bộ dựng gói phát hành cho Windows (bot.mjs, launcher.mjs, boot.mjs, manifest.json, thư mục assets với defaults.json) và quy trình GitHub tự đăng bản phát hành sau khi CI đạt trên nhánh main: tệp zip, mã SHA-256 và ghi chú tiếng Việt gom từ các tệp trong changes/, cùng bước kiểm tra bản mới chạy được với dữ liệu của bản cũ. Thêm kiểm tra CI: không được sửa các tệp migration đã phát hành. Nâng thời gian chờ của các bài kiểm tra tích hợp lên 20 giây.
Lý do: để bản cập nhật tới máy của Tri là một gói đã được kiểm tra, không phải mã nguồn thô; và để bản cũ vẫn chạy được trên cơ sở dữ liệu đã được bản mới cập nhật (khi cần quay lại).
