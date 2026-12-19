---
kind: core
---
Bot nay chạy được trên máy chủ Linux bằng Docker, không cần trình cài đặt Windows. Có sẵn Dockerfile và tệp mẫu
docker-compose.yml; mọi dữ liệu nằm trong một ổ /data. Trên máy chủ, Bảng điều khiển chỉ mở ra mạng khi đã có mật khẩu;
chưa có thì chỉ mở trên chính máy và có báo động nói cách đặt. Khoá bí mật trên Linux nay được mã hoá (AES-256-GCM) bằng
khoá riêng của máy. Trong Docker, nút cập nhật trên trang Bảo trì được thay bằng hướng dẫn cập nhật bản image mới. Máy
Windows đang chạy không có gì thay đổi.
<!-- en -->
The bot can now run on a Linux server with Docker, without the Windows installer. A Dockerfile and an example
docker-compose.yml are included; all data lives in one /data volume. On a server the dashboard opens to the network
only once a password is set; without one it listens on the machine itself and an alert says how to set one. Secrets on
Linux are now encrypted (AES-256-GCM) with the machine's own key. In Docker, the update buttons on the Maintenance page
are replaced by how to update to a new image. The Windows computer that runs today sees no change.
