---
kind: core
---
Bot đã chạy được như một chương trình hoàn chỉnh: lệnh `start`, `self-test`, `check`, `doctor`, `migrate`, `backup`, `restore`, `features`. Bot ghi nhịp tim mỗi 30 giây vào `data/health.json`, chỉ cho chạy một bot trên mỗi thư mục dữ liệu, không chạy trên máy đã chuyển đi (MOVED.txt), tự sao lưu ban đêm, dọn dữ liệu cũ, kiểm tra cơ sở dữ liệu hằng ngày, kiểm tra AI và đồng hồ máy mỗi giờ; khi đồng hồ lệch quá 2 phút thì tạm giữ tin gửi phụ huynh và học sinh.
Lý do: ghép mọi phần đã làm thành bot chạy được, để bộ cập nhật và Bảng điều khiển dựa vào.
