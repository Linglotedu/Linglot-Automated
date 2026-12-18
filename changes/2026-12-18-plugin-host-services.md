---
kind: core
---
Lõi cho phép gói tính năng dùng thêm: xem danh sách nhóm và thành viên của kênh (chỉ đọc), mã nhóm điều hành/thử nghiệm đã chọn, khóa bí mật đã lưu và hàm fetch; mỗi thao tác (action) nhận thêm ngữ cảnh của tính năng chứa nó (cơ sở dữ liệu của tính năng, cài đặt, mẫu tin, dịch vụ của gói).
Lý do: tính năng "Sổ nhóm Zalo" cần đọc danh sách nhóm, gửi câu hỏi đúng vào nhóm điều hành đã chọn và đọc bảng tính Google; thao tác nhập danh sách lớp cần ghi vào bảng của tính năng. Không đổi hành vi của các tính năng đang chạy.
