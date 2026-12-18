---
kind: core
---
Trang Zalo phân biệt rõ hai trường hợp: “Chưa có mạng, bot đang chờ mạng” (bot tự thử lại mỗi 20 phút, không
cần quét mã) và phiên đăng nhập đã hỏng (cần mã QR). Khi Zalo chưa kết nối, trang luôn có thêm nút “Quét mã
QR mới / Scan a new QR code” để cô tự chọn quét mã mới. Tin báo động chỉ gửi khi mất kết nối liền hơn 20 phút,
và mỗi lần mất kết nối có tin riêng, kể cả khi mạng chập chờn. Trình cập nhật báo đúng bản đang thật sự chạy.
<!-- en -->
The Zalo page tells two cases apart: “No network yet, the bot is waiting for the network” (the bot retries every 20 minutes, no scan needed) and a broken sign-in session (a QR code is needed). When Zalo is not connected, the page always has a “Scan a new QR code” button so you can choose to scan a new code. The alarm is sent only after more than 20 minutes without a connection, and each loss of connection gets its own message, even on a flaky network. The updater reports the version actually running.
