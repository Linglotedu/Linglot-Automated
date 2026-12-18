---
kind: core
---
Khi không có mạng, bot không tạo mã QR nữa (cả khi bấm “Đăng nhập lại” lẫn khi khởi động lại máy): bot chờ và
tự thử lại bằng phiên đăng nhập đã lưu mỗi 20 phút; trang báo “Chưa có mạng, bot sẽ tự thử lại”. Chỉ khi Zalo
từ chối phiên đã lưu mới cần quét mã QR. Tin “Zalo đã kết nối lại” nay tới Telegram. Trình cập nhật báo đúng
bản đang chạy sau khi quay lại; nếu máy không còn bản nào chạy được, bộ khởi chạy báo thẳng qua Telegram.
