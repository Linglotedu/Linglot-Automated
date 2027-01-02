# Phòng điều khiển / Control room (control-room)

Ban quản lý bật, tạm dừng Vinh, hỏi bot chạy thế nào, gửi thông báo nhiều nhóm, duyệt tin vào nhóm chính. Dùng ở nhóm điều hành, nhóm thử nghiệm hoặc tin riêng. Ở trong nhóm không tự cho ai vai trò.

Quy định: BS-1 §4.

## Khi nào chạy

- Khi có người nói; cảnh báo cho quản trị viên thì gửi ngay khi có.

## Lệnh

- "Vinh bắt đầu với lớp B1.9 trước" (Vinh start), "Vinh tạm nghỉ" (pause), "Vinh tạm nghỉ lớp B1.9" (pause one class).
- "trạng thái" (status), "gửi tất cả nhóm chính: <nội dung>" (send to groups).
- "dừng gửi", "tiếp tục gửi", "hướng dẫn" (help): việc nhờ Vinh được, và việc Vinh tự làm (theo mô tả của từng tính năng đang chạy; việc chỉ ban quản lý đọc thì chỉ nói với ban quản lý).

## Lưu ý

- **Bắt đầu**: hỏi lại một lần rồi các tính năng gửi gia đình, giáo viên sang tự động (trừ zoom-attendance, công tắc riêng). Nêu lớp thì chỉ lớp đó. Đang chạy mà thêm lớp thì việc nào đang để nháp vẫn để nháp. Lớp nào Vinh còn chưa biết gì (danh sách, lịch, người dạy) thì nói cả trước và sau khi bắt đầu, và xin link file của lớp. Nút **Bắt đầu** ở trang Tính năng cũng vậy. Việc làm lúc lớp còn ở nháp mà vẫn cần thì lúc đó vào nhóm giáo viên: [câu gia đình hỏi](handoff.md) trong 3 ngày chưa ai trả lời.
- **Tạm nghỉ**: về nháp (cả zoom-attendance), bỏ giới hạn lớp và tin đang chờ.
- **Thông báo**: đúng nguyên văn, sau khi duyệt bản xem trước.
- **Nhóm chính**: chỉ [reminders](reminders.md), [friday-progress](friday-progress.md), [weekly-stats](weekly-stats.md) tự đăng. Tin khác hỏi ở nhóm điều hành: "duyệt" (hoặc thả 👍, tim), "sửa: …", "không".
- **Bảo dừng khi tin đã đi** (bảng tuần, thông báo, tin nhắc): Vinh nói đã đăng lúc mấy giờ, ở nhóm nào và hỏi có thu hồi không; chỉ [thu hồi](class-insight.md) khi được bảo rõ, Zalo không cho nữa thì đề nghị đính chính.
- **Dừng gửi**: không cần duyệt; chỉ còn nhóm điều hành và tin riêng nhân viên nhận tin.
- **Tin không tới**: tin ai đó nhờ gửi mà Zalo lỗi thì Vinh báo lại một lần ở nơi đã nhờ, nhiều nhóm gộp một câu. Nhờ trong nhóm gia đình thì báo riêng người nhờ.
- **AI hết tiền hoặc không trả lời**: Vinh nhắn riêng quản trị viên (vai trò admin): khi phải chạy bằng tài khoản dự phòng (đắt hơn), khi đã dừng hẳn, và khi chạy lại được. Mỗi loại nhiều nhất một tin mỗi ngày; hỏng dưới 1 phút thì không nhắn. Riêng một mô hình chính không trả lời từ 30 phút, hay lỗi, quá chậm hoặc đắt gấp đôi, cũng được nhắn, kể cả khi mô hình dự phòng đang làm thay.
- **Máy có vấn đề**: cảnh báo nghiêm trọng, ổ đĩa sắp đầy, sao lưu hỏng, đồng hồ lệch, tính năng không nạp được, công việc định kỳ bị tạm dừng thì Vinh nhắn riêng quản trị viên, mỗi loại một lần mỗi ngày. Mất Zalo thì không nhắn. Cảnh báo khác xem ở Bảng điều khiển.
- Người lạ nhắn riêng: không nghe gì về lớp.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `broadcastTargets` | `main-groups` | `test-only`: chỉ gửi vào nhóm thử nghiệm |
