# Thống kê tạm thời tối thứ 6 / Friday provisional table (friday-progress)

## Mục đích

20:30 tối thứ 6 Vinh đăng lên nhóm chính từng lớp ảnh bảng thống kê tạm thời của tuần, để các em biết bài nào còn thiếu. Ngay
sau đó từng em nhận danh sách bài còn thiếu trong nhóm riêng (tính năng nhắc bài).

## Ai dùng

Học sinh, phụ huynh đọc trong nhóm chính. Thầy cô tự đăng bảng thì Vinh không đăng. Ban quản lý nhận cảnh báo khi lớp không có
đúng một nhóm chính.

## Khi nào chạy

- **Thứ 6, 20:30** (`postAt`), đến **22:30** (`until`); quá giờ thì bỏ, không đăng muộn. Từng lớp, xong lớp nào đăng lớp đó.
- Cùng bảng và cùng cột với thống kê thứ 2 (xem `weekly-stats.md`), lấy những gì có lúc đó: điểm đã có, "Chưa nộp" cho bài đã
  đến hạn mà chắc chắn chưa nộp, ô trống cho điều chưa biết (bài thứ 7 chưa đến hạn, TAK12 và bài trên web khi chưa có bảng kết
  quả). Chữ thầy cô viết mà Vinh không hiểu thì để "–".
- Bảng đã gửi đi (hoặc lớp không có gì để đăng, hoặc không có nhóm chính): báo cho tính năng nhắc bài gửi danh sách bài thiếu
  (`stats.friday`). Bảng thầy cô tự đăng từ 20:30 cũng vậy; đăng trước đó thì danh sách vẫn đi theo giờ tối.
- Thầy cô tự đăng từ 12:00 thứ 6 (`byPersonFrom`): tin có từ 3 dấu ✅/❌ hoặc chữ "tiến độ", "thống kê tạm thời", hoặc ảnh mà AI
  thấy là bảng kết quả có tên học sinh của lớp.
- Tuần không có bài (nghỉ) thì không có bảng.

## Theo quy định nào

BS-1 (§4, §6, §10): thống kê tạm thời tối thứ 6 không cần duyệt, ô trống được phép. Quy trình trợ giảng 4; Điều 14.1.

## Lệnh

Không có.

## Tin nhắn mẫu

Kèm ảnh bảng, trong nhóm chính (`table`): "Thống kê bài tập tạm thời lớp B1.9, tuần 21/12 - 27/12. Ô trống là chưa có kết
quả." / "Provisional homework table of class B1.9, week 21/12 - 27/12. A blank means no result yet."

## Duyệt

Không cần (BS-1 §4). Ở chế độ "cần duyệt" thì ban quản lý duyệt trước.

## Chế độ

Bắt đầu ở "nháp": bảng là bản nháp, không báo cho tính năng nhắc bài (danh sách bài thiếu đi lúc 21:00 như khi không có bảng).
"Tự động": đăng không cần duyệt. Không còn giới hạn "cần duyệt".

## Có thể sai ở đâu

- Lớp không có đúng một nhóm chính: không đăng, ban quản lý được cảnh báo (trừ nháp).
- Máy tắt qua 22:30: bỏ, bản tin sáng ghi lại.
- Không đọc được file của lớp: bảng lập từ điểm Vinh có.

## Tắt

Đặt chế độ "friday-progress" về "tắt". Danh sách bài thiếu vẫn đi lúc 21:00.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `postAt.weekday`, `postAt.at` | 5, 20:30 | Thứ và giờ đăng |
| `until` | 22:30 | Sau giờ này không đăng |
| `byPersonFrom` | 12:00 | Từ giờ này bảng thầy cô đăng tính là đã làm |
| `kinds.<loại>` | bật, trừ `test` | Loại bài Vinh theo dõi (cũng là bài tập các tính năng khác đếm) |
