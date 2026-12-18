---
kind: core
---
Lõi cho phép gói tính năng dùng thêm: xem danh sách nhóm và thành viên của kênh (chỉ đọc), mã nhóm điều hành/thử nghiệm đã chọn, khóa bí mật đã lưu và hàm fetch; mỗi thao tác (action) nhận thêm ngữ cảnh của tính năng chứa nó (cơ sở dữ liệu của tính năng, cài đặt, mẫu tin, dịch vụ của gói).
Lý do: tính năng "Sổ nhóm Zalo" cần đọc danh sách nhóm, gửi câu hỏi đúng vào nhóm điều hành đã chọn và đọc bảng tính Google; thao tác nhập danh sách lớp cần ghi vào bảng của tính năng. Không đổi hành vi của các tính năng đang chạy.
Bổ sung: gói tính năng chỉ đọc được các khóa bí mật và chỉ gọi được các địa chỉ mạng mà tính năng khai báo (secrets, hosts); lõi có thêm hàm đọc danh sách nhóm đang hoạt động, nhóm theo học sinh và tin nhắn của một người; file cài đặt mặc định của gói được đóng gói vào bản phát hành và lõi đọc từ thư mục assets khi gói không chỉ đường dẫn.
