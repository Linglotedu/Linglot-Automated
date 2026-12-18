---
kind: core
---
Trên máy đã cài, bot không chạy nữa khi tệp cấu hình máy (machine.yaml) bị mất, trống hoặc không ghi là dịch vụ Windows. Trước đây bot âm thầm chạy như máy thử nghiệm: không có khoá, không có nhóm đã chọn. Nay bot dừng, ghi lý do trên Bảng điều khiển và báo Tri qua Telegram; chạy lại trình cài đặt sẽ sửa tệp (giữ các cài đặt khác).
Bot cũng không tự tạo cơ sở dữ liệu mới rỗng khi cơ sở dữ liệu cũ bị mất trên máy đã từng có: nó dừng và báo Tri để khôi phục từ bản sao lưu. Lần chạy đầu tiên vẫn tạo cơ sở dữ liệu như trước.
<!-- en -->
On an installed computer the bot no longer runs when the machine's configuration file (machine.yaml) is missing, empty or does not say it is a Windows service. Until now it quietly ran as a development machine: no keys, no chosen groups. Now it stops, shows the reason on the dashboard and tells Tri on Telegram; running the installer again repairs the file (keeping the other settings).
The bot also no longer makes a new empty database when the one it had is gone: it stops and tells Tri to restore from a backup. The very first start still makes the database as before.
