---
kind: core
---
Máy tự cập nhật mỗi ngày lúc 03:00 (giờ Việt Nam): trình khởi chạy kiểm tra bản mới và cài theo đúng
các bước như khi bấm “Cập nhật bây giờ” (sao lưu, cập nhật dữ liệu, theo dõi 5 phút, tự quay lại bản cũ
nếu lỗi). Hôm nào bot đang gửi tin hàng loạt, hoặc đang có lần cập nhật khác, thì để sang hôm sau.
Telegram nhận một dòng báo khi cập nhật xong và một cảnh báo khi không thành công. Cô tạm dừng hoặc bật
lại ở mục Bảo trì, phần “Tự cập nhật”; giờ cập nhật đổi ở mục Cài đặt (cài đặt updates.autoAt).
<!-- en -->
The computer updates itself every day at 03:00 (Vietnam time): the launcher checks for a new version and installs it with the same steps as “Update now” (backup, data update, 5 minutes of watching, automatic return to the old version on failure). On a day the bot is sending a broadcast, or another update is running, it waits until the next day. Telegram gets one line when an update finishes and an alert when it fails. Pause it or turn it back on under Maintenance, “Automatic update” (“Pause automatic updates” / “Turn automatic updates back on”); change the time under Settings (setting updates.autoAt).
