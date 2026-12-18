---
kind: fix
---
Bot chỉ chạy một lần đăng nhập Zalo tại một thời điểm, kể cả khi một lần đăng nhập bằng mã QR bị treo: trong
lúc đó hai nút trên trang Zalo báo “Bot đang đăng nhập, cô chờ một chút”. Nếu một lần đăng nhập treo hơn 10 phút
không có tiến triển, bot gửi một tin báo động và tự khởi động lại; phiên đăng nhập đã lưu được giữ. Một lần đăng
nhập trả lời muộn nhưng thành công vẫn được dùng, không bắt quét mã.
