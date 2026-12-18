---
kind: core
---
Khi Zalo mất kết nối hơn 20 phút, bot vẫn tự thử lại mỗi 20 phút bằng phiên đăng nhập đã lưu (không tạo mã
QR), nên khi mạng có lại thì bot tự kết nối. Tri nhận một tin báo động lúc đó và một tin khi đã kết nối lại.
Nút “Đăng nhập lại” thử phiên đã lưu trước; chỉ khi không được mới tạo mã QR, và chỉ mã QR mới bị giới hạn.
Trình cập nhật thử ghi lại con trỏ phiên bản trong khoảng 20 giây khi Windows tạm khoá tệp, và bộ khởi chạy
không bao giờ chạy một bản đã bị đánh dấu lỗi (dùng bản tốt mới nhất và báo động).
