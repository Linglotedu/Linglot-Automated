---
kind: fix
---
Bot không bao giờ đăng nhập Zalo hai lần cùng lúc: trong lúc bot đang đăng nhập bằng phiên đã lưu, nút “Quét
mã QR mới” tạm ẩn và trang báo “Bot đang đăng nhập, cô chờ một chút”. Khi việc đăng nhập quá lâu không có trả
lời, bot coi là chưa có mạng và giữ phiên đã lưu để tự thử lại, không đòi quét mã.
