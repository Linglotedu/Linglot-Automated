# <Tên tính năng bằng tiếng Việt> (<feature-id>)

<!--
Mẫu cho mọi tài liệu tính năng. Chép tệp này thành docs/features/<feature-id>.md và điền từng mục.
Viết tiếng Việt có dấu, câu ngắn, cho cô Thu Hà đọc được. Xóa khối hướng dẫn này và các chỗ <...> khi điền xong.
Một mục không áp dụng thì ghi "Không có." chứ đừng xóa mục.
-->

## Mục đích

<Tính năng làm việc gì, giải quyết việc gì cho trung tâm. Hai, ba câu.>

## Ai dùng

<Ai được lợi, ai ra lệnh, ai duyệt: ban quản lý (BQL), quản trị viên, giáo viên, trợ giảng, phụ huynh, học sinh.>

## Khi nào chạy

<Giờ cố định (giờ Việt Nam), sự kiện kích hoạt (tin nhắn, nhóm đổi tên...), lệnh gõ tay.>

## Theo quy định nào

<Điều khoản trong docs/reference/ mà tính năng dựa vào, trùng với `source` trong `defineFeature` và `_source` trong
packs/linglot/config/defaults.yaml. Chưa có quy định thì ghi "Quyết định của <ai>, ngày <dd/mm/yyyy>".>

## Lệnh

<Mỗi lệnh gõ trong Zalo: câu gõ, ai được gõ, gõ ở đâu. Không có thì ghi "Không có.">

## Tin nhắn mẫu

<Đúng từng chữ bot gửi, lấy từ packs/linglot/templates/<feature-id>/vi/*.md. Ghi rõ gửi vào nhóm nào.>

## Duyệt

<Việc nào cần người duyệt (mã #A, #G...), ai duyệt, trả lời thế nào, hết hạn khi nào.>

## Chế độ

<Bắt đầu ở "nháp" (shadow). Ở nháp, cần duyệt (confirm), tự động (auto) tính năng làm gì và không làm gì.
Mức cao nhất cho phép (maxMode) nếu có.>

## Có thể sai ở đâu

<Các trường hợp lỗi đã biết và bot xử lý thế nào: thiếu cài đặt, nhóm đổi tên, Zalo mất kết nối, AI không trả lời...>

## Tắt

<Đặt chế độ của "<feature-id>" về "tắt" ở mục Tính năng của Bảng điều khiển. Ghi thêm nếu tắt có hậu quả gì.>

## Cài đặt

<Phạm vi `<feature-id>`: từng khóa, giá trị mặc định, ý nghĩa. Mặc định nằm trong
packs/linglot/config/defaults.yaml (ghi đè mặc định trong mã của tính năng). Trên một máy, mọi giá trị
được khai báo trong `settings.fields` (nhãn tiếng Việt, sửa được, cần gõ xác nhận hay chỉ xem) thì hiện ở Bảng
điều khiển, mục Cài đặt, phần “Sửa cài đặt”.>
