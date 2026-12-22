# Thống kê tạm thời tối thứ 6 / Friday provisional table (friday-progress)

## Mục đích

20:30 tối thứ 6 Vinh đăng lên nhóm chính từng lớp ảnh bảng thống kê tạm thời của tuần, để các em biết bài nào còn thiếu. Ngay
sau đó từng em nhận danh sách bài còn thiếu trong nhóm riêng ([nudges](nudges.md)).

## Ai dùng

Học sinh, phụ huynh đọc trong nhóm chính. Thầy cô tự đăng bảng thì Vinh không đăng.

## Khi nào chạy

- **Thứ 6, 20:30** (`postAt`) đến **22:30** (`until`); quá giờ thì bỏ, không đăng muộn.
- Cùng bảng và cột với thống kê thứ 2 ([weekly-stats](weekly-stats.md)), lấy những gì có lúc đó: điểm đã có, "Chưa nộp" cho bài đã
  đến hạn chắc chắn chưa nộp, ô trống cho điều chưa biết; chữ thầy cô viết mà Vinh không hiểu thì để "–".
- Thầy cô tự đăng từ 12:00 thứ 6 (`byPersonFrom`) một bảng kết quả của lớp (Vinh nhận ra theo nội dung) thì tính là đã đăng.
- Bảng đã đăng (bởi Vinh hay thầy cô), hoặc lớp không có gì để đăng: báo cho `nudges` gửi danh sách bài thiếu. Tuần nghỉ không có bảng.

## Theo quy định nào

BS-1 (§4, §6, §10): không cần duyệt, ô trống được phép. Quy trình trợ giảng 4; Điều 14.1.

## Lệnh

Không có.

## Tin nhắn mẫu

Kèm ảnh bảng, nhóm chính (`table`): "Thống kê bài tập tạm thời lớp B1.9, tuần 21/12 - 27/12. Ô trống là chưa có kết quả." /
"Provisional homework table of class B1.9, week 21/12 - 27/12. A blank means no result yet."

## Duyệt

Không cần (BS-1 §4).

## Chế độ

Bắt đầu ở "nháp": bảng là bản nháp; danh sách bài thiếu đi lúc 21:00 như khi không có bảng.

## Có thể sai ở đâu

- Lớp không có đúng một nhóm chính: không đăng, ban quản lý được cảnh báo.
- Máy tắt qua 22:30: bỏ, bản tin sáng ghi lại.
- Không đọc được file của lớp: bảng lập từ điểm Vinh có.

## Tắt

Đặt chế độ của "friday-progress" về "tắt" ở mục Tính năng của Bảng điều khiển. Danh sách bài thiếu vẫn đi lúc 21:00.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `postAt.weekday`, `postAt.at` | 5, 20:30 | Thứ và giờ đăng |
| `until` | 22:30 | Sau giờ này không đăng |
| `byPersonFrom` | 12:00 | Từ giờ này bảng thầy cô đăng tính là đã làm |
| `kinds.<loại>` | bật, trừ `test` | Loại bài Vinh theo dõi (các tính năng khác cũng đếm theo đây) |
