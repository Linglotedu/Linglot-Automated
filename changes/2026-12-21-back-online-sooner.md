---
kind: fix
---
Máy vừa khởi động mà chưa có mạng thì bot thử đăng nhập Zalo lại sau 1, 2 và 5 phút, rồi mới chuyển sang mỗi 20 phút. Trước đây phải chờ đủ 20 phút dù mạng đã có lại sau vài giây.
<!-- en -->
When the PC has just started and there is no network yet, the bot tries Zalo again after 1, 2 and 5 minutes before slowing to every 20. It used to wait the full 20 minutes even when the network came back within seconds.
