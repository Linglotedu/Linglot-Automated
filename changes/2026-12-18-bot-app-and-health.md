---
kind: core
---
Bot đã chạy được như một chương trình hoàn chỉnh: lệnh `start`, `self-test`, `check`, `doctor`, `migrate`, `backup`, `restore`, `features`. Bot ghi nhịp tim mỗi 30 giây vào `data/health.json`, chỉ cho chạy một bot trên mỗi thư mục dữ liệu, không chạy trên máy đã chuyển đi (MOVED.txt), tự sao lưu ban đêm, dọn dữ liệu cũ, kiểm tra cơ sở dữ liệu hằng ngày, kiểm tra AI và đồng hồ máy mỗi giờ; khi đồng hồ lệch quá 2 phút thì tạm giữ tin gửi phụ huynh và học sinh.
Lý do: ghép mọi phần đã làm thành bot chạy được, để bộ cập nhật và Bảng điều khiển dựa vào.
<!-- en -->
The bot now runs as a complete program: the commands `start`, `self-test`, `check`, `doctor`, `migrate`, `backup`, `restore`, `features`. The bot writes a heartbeat every 30 seconds to `data/health.json`, allows only one bot per data folder, does not run on a computer whose data was moved away (MOVED.txt), backs up every night, cleans old data, checks the database daily, and checks the AI service and the computer clock every hour; when the clock is more than 2 minutes off, messages to parents and students are held.
Why: to join every part built so far into a running bot that the updater and the dashboard rely on.
