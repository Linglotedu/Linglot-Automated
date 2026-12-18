---
kind: core
---
Khi Zalo mất kết nối hơn 20 phút, bot vẫn tự thử lại mỗi 20 phút bằng phiên đăng nhập đã lưu (không tạo mã
QR), nên khi mạng có lại thì bot tự kết nối. Tri nhận một tin báo động lúc đó và một tin khi đã kết nối lại.
Nút “Đăng nhập lại” thử phiên đã lưu trước; chỉ khi không được mới tạo mã QR, và chỉ mã QR mới bị giới hạn.
Trình cập nhật thử ghi lại con trỏ phiên bản trong khoảng 20 giây khi Windows tạm khoá tệp, và bộ khởi chạy
không bao giờ chạy một bản đã bị đánh dấu lỗi (dùng bản tốt mới nhất và báo động).
<!-- en -->
When Zalo has been disconnected for more than 20 minutes, the bot still retries every 20 minutes with the saved session (no QR code), so it reconnects by itself when the network is back. Tri gets one alarm at that point and one message when it is connected again. “Sign in again” tries the saved session first; only if that fails does it make a QR code, and only QR codes are limited. The updater retries writing the version pointer for about 20 seconds when Windows briefly locks the file, and the launcher never runs a version marked as failed (it uses the newest good version and raises an alarm).
