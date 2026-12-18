---
kind: core
---
Lõi cho phép gói tính năng dùng thêm: xem danh sách nhóm và thành viên của kênh (chỉ đọc), mã nhóm điều hành/thử nghiệm đã chọn, khóa bí mật đã lưu và hàm fetch; mỗi thao tác (action) nhận thêm ngữ cảnh của tính năng chứa nó (cơ sở dữ liệu của tính năng, cài đặt, mẫu tin, dịch vụ của gói).
Lý do: tính năng "Sổ nhóm Zalo" cần đọc danh sách nhóm, gửi câu hỏi đúng vào nhóm điều hành đã chọn và đọc bảng tính Google; thao tác nhập danh sách lớp cần ghi vào bảng của tính năng. Không đổi hành vi của các tính năng đang chạy.
Bổ sung: gói tính năng chỉ đọc được các khóa bí mật và chỉ gọi được các địa chỉ mạng mà tính năng khai báo (secrets, hosts); lõi có thêm hàm đọc danh sách nhóm đang hoạt động, nhóm theo học sinh và tin nhắn của một người; file cài đặt mặc định của gói được đóng gói vào bản phát hành và lõi đọc từ thư mục assets khi gói không chỉ đường dẫn.
<!-- en -->
The core lets feature packs use more: the channel's groups and members (read only), the chosen control and test group ids, the saved secret keys and the fetch function; each action also gets the context of its feature (the feature's database, settings, message templates, the pack's services).
Why: the “Zalo group register” feature needs to read the group list, send questions to the chosen control group and read Google spreadsheets; importing a class list needs to write to the feature's table. Running features behave as before.
Also: a feature pack can read only the secret keys and call only the network addresses its feature declares (secrets, hosts); the core can read the active groups, the groups by student and one person's messages; a pack's default settings file is packed into the release and the core reads it from the assets folder when the pack gives no path.
