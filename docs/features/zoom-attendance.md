# Chuyển tin điểm danh Zoom / Zoom attendance relay (zoom-attendance)

## Mục đích

Công cụ Zoom của trung tâm biết ai đã vào lớp và viết sẵn tin điểm danh. Linglot chỉ đăng nguyên văn tin đó vào nhóm GV LINGLOT ONLINE:
không viết lại, không hỏi AI. Đây là tính năng duy nhất được viết vào nhóm này.

## Ai dùng

Giáo viên đọc tin. Tri bật, tắt và giữ khoá.

## Khi nào chạy

Khi công cụ Zoom gửi tin đến `POST /relay/staff-message` của Bảng điều khiển. Quy ước tin và câu trả lời:
[hợp đồng chuyển tin](../design/2026-12-18-zoom-attendance-integration.md).

## Theo quy định nào

BS-1 §12.

## Lệnh

Không có.

## Tin nhắn mẫu

Không có mẫu: lời do công cụ Zoom viết, ví dụ "B2.11 vắng Minh Anh ạ", "Minh Anh vào rồi ạ".

## Duyệt

Không có.

## Chế độ

Bắt đầu ở "nháp": tin chỉ được lưu, và không gửi bù khi bật lên. Bật riêng ở mục Tính năng của Bảng điều khiển; câu "Vinh bắt đầu đi"
không bật tính năng này, còn câu bảo Vinh tạm dừng thì đưa nó về nháp.

## Có thể sai ở đâu

- Zalo mất kết nối, tính năng đang tắt hoặc chưa rõ nhóm giáo viên chung: báo công cụ Zoom gửi lại sau.
- Tin đến hoặc còn chờ quá giờ hết hạn: bỏ, không đăng muộn.
- Cùng một tin gửi hai lần: chỉ đăng một lần.
- Khoá sai: từ chối, không đọc nội dung.

## Tắt

Đặt chế độ của "zoom-attendance" về "tắt" ở mục Tính năng của Bảng điều khiển.

## Cài đặt

Không có cài đặt. Khoá tạo ở mục Cài đặt, phần Khoá, "Khoá nhận tin điểm danh từ công cụ Zoom": khoá chỉ hiện một lần; tạo khoá mới thì
khoá cũ hết dùng.
