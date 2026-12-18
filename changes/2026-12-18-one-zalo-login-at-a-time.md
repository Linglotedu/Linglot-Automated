---
kind: fix
---
Bot không bao giờ đăng nhập Zalo hai lần cùng lúc: trong lúc bot đang đăng nhập bằng phiên đã lưu, nút “Quét
mã QR mới” tạm ẩn và trang báo “Bot đang đăng nhập, cô chờ một chút”. Khi việc đăng nhập quá lâu không có trả
lời, bot coi là chưa có mạng và giữ phiên đã lưu để tự thử lại, không đòi quét mã.
<!-- en -->
The bot never signs in to Zalo twice at once: while the bot is signing in with the saved session, the “Scan a new QR code” button is hidden and the page says “The bot is signing in, please wait a moment”. When signing in gets no answer for too long, the bot treats it as no network and keeps the saved session to retry by itself, without asking for a scan.
