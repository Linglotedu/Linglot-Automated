---
kind: core
---
Thêm bộ dựng gói phát hành cho Windows (bot.mjs, launcher.mjs, boot.mjs, manifest.json, thư mục assets với defaults.json) và quy trình GitHub tự đăng bản phát hành sau khi CI đạt trên nhánh main: tệp zip, mã SHA-256 và ghi chú tiếng Việt gom từ các tệp trong changes/, cùng bước kiểm tra bản mới chạy được với dữ liệu của bản cũ. Thêm kiểm tra CI: không được sửa các tệp migration đã phát hành. Nâng thời gian chờ của các bài kiểm tra tích hợp lên 20 giây.
Lý do: để bản cập nhật tới máy của Tri là một gói đã được kiểm tra, không phải mã nguồn thô; và để bản cũ vẫn chạy được trên cơ sở dữ liệu đã được bản mới cập nhật (khi cần quay lại).
<!-- en -->
Added the release bundle builder for Windows (bot.mjs, launcher.mjs, boot.mjs, manifest.json, an assets folder with defaults.json) and a GitHub workflow that publishes a release after CI passes on main: a zip file, its SHA-256 and notes gathered from the files in changes/, plus a check that the new version runs on the old version's data. Added a CI check: released migration files must not be edited. Raised the integration test timeout to 20 seconds.
Why: so an update reaching Tri's computer is a tested bundle, not raw source code; and so the old version still runs on a database the new version has updated (for a rollback).
