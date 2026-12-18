---
kind: core
---
Khi không có mạng, bot không tạo mã QR nữa (cả khi bấm “Đăng nhập lại” lẫn khi khởi động lại máy): bot chờ và
tự thử lại bằng phiên đăng nhập đã lưu mỗi 20 phút; trang báo “Chưa có mạng, bot sẽ tự thử lại”. Chỉ khi Zalo
từ chối phiên đã lưu mới cần quét mã QR. Tin “Zalo đã kết nối lại” nay tới Telegram. Trình cập nhật báo đúng
bản đang chạy sau khi quay lại; nếu máy không còn bản nào chạy được, bộ khởi chạy báo thẳng qua Telegram.
<!-- en -->
With no network, the bot no longer makes a QR code (neither on “Sign in again” nor after a restart): it waits and retries with the saved session every 20 minutes; the page says “No network yet, the bot will retry by itself”. A QR scan is needed only when Zalo refuses the saved session. The “Zalo reconnected” message now reaches Telegram. The updater reports the version actually running after a rollback; if no version on the computer can run, the launcher says so directly on Telegram.
