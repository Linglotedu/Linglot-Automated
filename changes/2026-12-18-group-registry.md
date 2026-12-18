---
kind: feature
---
Thêm tính năng "Sổ nhóm Zalo" (group-registry), tính năng đầu tiên của gói Linglot, chạy ở chế độ shadow: bot đọc tên các nhóm Zalo để biết đâu là nhóm chính của lớp, nhóm riêng của từng học sinh, nhóm 1-1, nhóm giáo viên; đối chiếu tên học sinh trong tên nhóm với danh sách lớp (tab DANH SÁCH của bảng tính); nhóm nào chưa chắc thì gom thành một tin xác nhận mỗi ngày lúc 18:00 gửi vào nhóm điều hành ("#G7 đúng", "#G7 sai", "#G7 là <tên>"). Có các lệnh "đồng bộ nhóm", "nhóm chưa khớp", "nhập danh sách <lớp>". Nhóm điều hành và nhóm thử nghiệm vẫn do trang quản trị chọn bằng mã nhóm, tên chỉ để gợi ý. Không gửi gì cho phụ huynh hay học sinh.
Lý do: các tính năng sau cần biết mỗi nhóm thuộc lớp nào và học sinh nào, và không bao giờ gửi vào nhóm mà người chưa xác nhận.
Cần Google: đọc danh sách lớp cần khóa tài khoản dịch vụ (GOOGLE_SA_JSON) và liên kết bảng tính từng lớp; chưa có thì bot báo "chưa cấu hình" và không làm gì. Không thêm thư viện mới: gọi Google Sheets bằng fetch có sẵn; gói Linglot thêm zod (đã dùng ở lõi) để kiểm tra mã lớp và cài đặt.
