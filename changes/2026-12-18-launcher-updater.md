---
kind: core
---
Trình khởi chạy tự cập nhật bot từ GitHub Releases: tải bản mới, kiểm tra mã SHA-256, giải nén bằng `tar.exe` của Windows, cho bản mới tự kiểm tra và thử cập nhật cơ sở dữ liệu trên bản sao, rồi mới dừng bot, sao lưu, cập nhật cơ sở dữ liệu và chuyển sang bản mới. Bản mới được theo dõi 5 phút; nếu chạy không ổn thì tự quay lại bản cũ. Cập nhật cơ sở dữ liệu lỗi thì khôi phục bản sao trước khi cập nhật. Ghi chú cập nhật liệt kê mọi bản ở giữa và các mặc định đã bị ghi đè trên máy này mà bản mới thay đổi. Trong 24 giờ sau khi cập nhật, công việc định kỳ nào lỗi sẽ thành cảnh báo kèm gợi ý quay lại bản trước. Giữ 3 bản gần nhất. Khi bản mới cần trình khởi chạy mới hơn, trình khởi chạy tự thay mình rồi làm tiếp.
Lý do: cập nhật không bao giờ được để bot của trung tâm hỏng; mọi bước trước khi chuyển bản đều không đụng tới bản đang chạy.
