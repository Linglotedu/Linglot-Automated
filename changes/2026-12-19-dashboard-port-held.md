---
kind: fix
---
Khi một chương trình khác giữ cổng của Bảng điều khiển, trước đây bot chỉ ghi vào nhật ký và không ai biết trang (và mã QR Zalo) không mở được. Nay bot gửi một cảnh báo nghiêm trọng cho Tri và tự thử mở lại trang mỗi phút. Trình cài đặt cũng chọn cổng trống kế tiếp nếu cổng 47800 đang bị giữ, và không tạo biểu tượng chứa mã truy cập khi một chương trình lạ trả lời ở cổng đó.
<!-- en -->
When another program holds the dashboard's port, the bot used to write it only to the log, and nobody knew the page (and the Zalo QR code) could not open. Now the bot sends Tri a critical alert and tries to open the page again every minute. The installer also picks the next free port when port 47800 is held, and makes no icons carrying the access token when a strange program answers on that port.
