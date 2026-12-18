---
kind: core
---
Trang Zalo phân biệt rõ hai trường hợp: “Chưa có mạng, bot đang chờ mạng” (bot tự thử lại mỗi 20 phút, không
cần quét mã) và phiên đăng nhập đã hỏng (cần mã QR). Khi Zalo chưa kết nối, trang luôn có thêm nút “Quét mã
QR mới / Scan a new QR code” để cô tự chọn quét mã mới. Tin báo động chỉ gửi khi mất kết nối liền hơn 20 phút,
và mỗi lần mất kết nối có tin riêng, kể cả khi mạng chập chờn. Trình cập nhật báo đúng bản đang thật sự chạy.
