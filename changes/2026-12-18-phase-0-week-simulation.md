---
kind: core
---
Thêm lệnh `simulate --days 7`: chạy thử cả một tuần của bot trên kênh Zalo giả, với đồng hồ giả, trong một thư mục tạm (không đụng dữ liệu thật, không kết nối Zalo) rồi in bản tóm tắt bằng tiếng Việt. Tuần mô phỏng gồm: đồng bộ và phân loại 47 nhóm, hỏi xác nhận các nhóm riêng chưa chắc, một tin gửi 6 nhóm chính có khởi động lại bot giữa chừng, một nhóm đổi tên và một nhóm xoá bot, một ngày AI hỏng, hai lần tài khoản Zalo bị đăng nhập ở nơi khác. Lệnh kết thúc với mã 0 khi mọi quy tắc gửi tin đều giữ (không quá 20 tin mỗi phút, mỗi cuộc trò chuyện cách nhau ít nhất 5 giây, không gửi vào nhóm phụ huynh và học sinh từ 21:30 đến 07:00, nhóm chính và nhóm riêng chỉ nhận tin đã duyệt), mã 1 khi có quy tắc nào sai.
Hai lỗi trong lõi được sửa nhờ tuần mô phỏng: khi AI hỏng lâu, bot từng gửi cảnh báo “Không gọi được AI” gần như mỗi giờ; nay chỉ báo một lần cho mỗi lần AI hỏng. Khi tài khoản Zalo bị chiếm hai lần trong 10 phút, kênh Zalo dừng nhưng trước đây không ai được báo; nay bot gửi một cảnh báo nghiêm trọng (Telegram và e-mail) với hướng dẫn đăng nhập lại.
Trong lõi: quy tắc “hai lần bị chiếm trong 10 phút” chuyển vào lõi để kênh Zalo và kênh giả dùng chung; kênh có thể báo thay đổi trạng thái cho bot. Không thêm thư viện mới.
Lý do: đây là phép thử cuối của Phase 0, chứng minh cả bot chạy an toàn trong một tuần trước khi chạy thật.
