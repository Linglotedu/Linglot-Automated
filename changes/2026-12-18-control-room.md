---
kind: feature
---
Thêm tính năng "Phòng điều khiển" (control-room), chạy ở chế độ shadow: ban quản lý hỏi "Trạng thái", "Bot đã gửi gì hôm nay (lớp B1.7)", nhờ bot "Gửi các nhóm B1.7, B2.2: ..." (bot đưa bản xem trước có mã #A, duyệt rồi mới gửi, báo tiến độ nửa chừng và khi xong), và mỗi sáng 07:30 nhận một tin tóm tắt. Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm, nhóm khác hiện trong bản xem trước nhưng bị từ chối khi duyệt. Lần đầu bot nhận ra nhóm điều hành (theo mã nhóm), mọi người trong nhóm được cấp vai trò BQL một lần; mã trong `admins:` của tệp cấu hình máy là quản trị viên.
Phần lõi: nền tảng cho gói thêm ba thứ (danh sách admin của máy, hàng đợi cảnh báo cho tin tóm tắt, tình trạng bot) và Broadcasts thêm cách ước tính có kịp gửi trước 21:30 không.
Lý do: ban quản lý cần xem và điều khiển bot ngay trong nhóm điều hành. Không thêm thư viện mới.
Phần lõi (đợt sửa): văn bản xin duyệt của một thao tác được dựng từ chính dữ liệu sẽ chạy (không nhận từ người gõ); thao tác có thể đánh dấu là bước nội bộ, ẩn khỏi hướng dẫn, hoặc không cần duyệt riêng ở chế độ confirm; có thêm quyền "mọi người"; mẫu tin của gói nằm riêng theo từng tính năng và bản phát hành báo lỗi nếu hai tên mẫu trùng nhau.
