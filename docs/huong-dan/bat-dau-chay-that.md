# Cho Vinh chạy thật

*English: [Going live](../guides/going-live.md)*

Dành cho ban quản lý. Cần sẵn: bot đang chạy, Zalo đã kết nối, đã chọn nhóm vận hành ([máy chủ](../server.md)). Tri đã tắt chế độ thử nghiệm, nếu không Vinh chỉ nhắn được nhóm thử.

Các câu trong khung xám chỉ là ví dụ với tên bịa. Cô nhắn trong **nhóm vận hành** bằng lời của mình.

## 1. Đánh dấu ban quản lý

Mở Bảng điều khiển, trang **Cài đặt**, phần **Người và vai trò**:

1. Đánh dấu **là ban quản lý** cho từng người được ra lệnh và duyệt tin.
2. Ở cột **Chủ trung tâm**, đánh dấu **quyết định cuối cùng** cho một người: hai người trả lời khác nhau thì Vinh theo người này.
3. Bấm **Lưu vai trò**.

## 2. Chia sẻ file lớp

1. Tri dán khoá Google một lần cho cả trung tâm: trang **Cài đặt**, dòng "Khoá khác (không bắt buộc)", ô **Tài khoản dịch vụ Google (JSON)**.
2. Trang **Trạng thái**, dòng Google, ghi địa chỉ e-mail của Vinh. Mở file lớp trên Google Sheets, bấm Chia sẻ, thêm địa chỉ đó với quyền Người chỉnh sửa.
3. Gửi link cho Vinh:

   ```
   lớp B1.9 bảng tính https://docs.google.com/spreadsheets/d/…
   ```

Vinh đọc danh sách học sinh, lịch học và bài tập từ file. Lớp chưa có file thì nói lịch học cho Vinh.

## 3. Nói ai dạy lớp nào

```
Lớp B1.9: GV chính cô Lan, trợ giảng cô Mai
```

Vinh đọc lại tên Zalo tìm thấy để cô xem đúng người chưa.

## 4. Bảo Vinh bắt đầu

```
Vinh bắt đầu đi với lớp B1.9
```

Vinh xem lớp đó trước, nói còn thiếu gì, rồi hỏi lại một lần. Cô đồng ý là mọi việc của lớp chạy; lớp khác vẫn là nháp. Vinh đang làm với lớp khác rồi thì việc nào đang để nháp vẫn để nháp. Không nêu lớp thì bắt đầu mọi lớp. Lớp kèm 1-1 thì gọi tên học viên: `Vinh bắt đầu với lớp kèm 1-1 Minh Anh`. Nút **Bắt đầu** ở trang **Tính năng** làm đúng việc này.

Ba thứ không tự bật: **Báo cáo tháng**, **Chuyển tin điểm danh Zoom**, và tính năng cô đã tắt. Muốn dùng thì bật ở trang **Tính năng**.

Nhóm chính chỉ cho trưởng nhóm, phó nhóm gửi tin thì đặt tài khoản Linglot làm **phó nhóm**. Không thì bảng thống kê và lời nhắc lịch Vinh gửi vào đó không ai thấy.

Cô không cần xác nhận từng nhóm có tên rõ (`B1.9 NHÓM CHÍNH`, `GV B1.9`, `B1.9. Tên bạn`), báo từng nhà, hay bật từng tính năng.

## Khi muốn dừng

`Vinh tạm nghỉ` đưa mọi việc về nháp. Lần sau bắt đầu lại thì phải nêu lại tên lớp. Chỉ một lớp: `Vinh tạm nghỉ lớp B1.9`. Các cách dừng khác: [Dừng và tắt](su-dung.md#dừng-và-tắt).
