---
kind: fix
---
Bot chỉ chạy một lần đăng nhập Zalo tại một thời điểm, kể cả khi một lần đăng nhập bằng mã QR bị treo: trong
lúc đó hai nút trên trang Zalo báo “Bot đang đăng nhập, cô chờ một chút”. Nếu một lần đăng nhập treo hơn 10 phút
không có tiến triển, bot gửi một tin báo động và tự khởi động lại; phiên đăng nhập đã lưu được giữ. Một lần đăng
nhập trả lời muộn nhưng thành công vẫn được dùng, không bắt quét mã.
<!-- en -->
The bot runs only one Zalo sign-in at a time, even when a QR sign-in hangs: meanwhile both buttons on the Zalo page say “The bot is signing in, please wait a moment”. If a sign-in hangs for more than 10 minutes with no progress, the bot sends an alarm and restarts itself; the saved session is kept. A sign-in that answers late but succeeds is still used, with no scan needed.
