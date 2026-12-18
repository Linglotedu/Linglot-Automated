---
kind: fix
---
Trình cài đặt nay:
- chờ bot khởi động và, nếu bot không chạy được, in lý do bằng tiếng Việt và tiếng Anh rồi báo "Cài đặt chưa xong" thay vì "Cài đặt xong.";
- khi cài lại, nói "đừng đóng cửa sổ này" trước khi tạm dừng bot. Nếu cửa sổ vẫn bị đóng hay bấm Ctrl+C giữa chừng, nó chạy lại bot ngay; một tác vụ hẹn giờ của Windows cũng chạy lại bot sau 5 phút, và được xoá khi cài xong;
- chọn cổng trống kế tiếp cho Bảng điều khiển khi cổng 47800 bị chương trình khác giữ, và chỉ tạo biểu tượng khi cổng đó không thuộc chương trình lạ.
Lý do: trước đây cửa sổ có thể báo xong khi bot không chạy, và đóng cửa sổ giữa lúc sửa chữa có thể để bot dừng tới lần khởi động lại máy.
<!-- en -->
The installer now:
- waits for the bot to start and, if it cannot run, prints the reason in Vietnamese and English and says "not finished" instead of "Installation finished.";
- on a reinstall, says "do not close this window" before it pauses the bot. If the window is closed anyway or Ctrl+C is pressed half way, it starts the bot again at once; a Windows scheduled task also starts the bot again after 5 minutes, and is deleted when the install finishes;
- picks the next free port for the dashboard when another program holds port 47800, and makes the icons only when that port does not belong to a strange program.
Why: the window could say done while the bot was not running, and closing it during a repair could leave the bot stopped until the computer restarted.
