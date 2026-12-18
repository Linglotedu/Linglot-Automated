---
kind: core
---
Thêm bộ cài đặt cho Windows (tệp Linglot-CaiDat.zip đi kèm mỗi bản phát hành). Giải nén rồi bấm đúp “Cai dat Linglot.cmd”: Windows hỏi quyền quản trị một lần, sau đó trình cài đặt kiểm tra máy (Windows 10 bản 2004 trở lên, còn 5 GB, có Internet), tạo thư mục C:\Linglot, tải và kiểm tra bản mới nhất, hỏi các khoá (Gemini, Telegram; bấm Enter để bỏ qua; có thể nhập từ tệp .env bằng --import-keys), khoá quyền thư mục dữ liệu, cài và chạy dịch vụ Linglot, tắt chế độ ngủ khi cắm điện, tạo ba biểu tượng “Bảng điều khiển Linglot”, “Cập nhật Linglot”, “Báo lỗi cho Tri” trên màn hình nền rồi mở Bảng điều khiển. Chạy lại tệp này là sửa chữa: chương trình được chép lại, dữ liệu giữ nguyên, dịch vụ chỉ cài lại khi bị mất. Việc đăng nhập Zalo vẫn làm ở mục “Zalo” của Bảng điều khiển.
Trong lõi: thêm hàm khoá quyền thư mục cài đặt và thư mục dữ liệu (theo SID, không phụ thuộc ngôn ngữ Windows); trang Bảo trì có mốc #bao-loi để biểu tượng “Báo lỗi cho Tri” mở đúng chỗ; trình khởi chạy cho bộ cài dùng lại phần tải và kiểm tra bản phát hành. Không thêm thư viện mới.
Lý do: để cài máy ở trung tâm chỉ cần một lần bấm đúp, cài lại an toàn, và không để lộ khoá bí mật.
