---
kind: feature
---
Tính năng mới "Theo dõi việc của giáo viên" (bắt đầu ở chế độ thử), phần link Zoom. Mỗi buổi học, bot xem trong nhóm
chính của lớp đã có link Zoom do GV, TA hay nhân viên gửi chưa (link phụ huynh gửi không tính). 15 phút trước giờ học
chưa có link thì bot nhắn riêng GV một lần; 5 phút trước giờ học vẫn chưa có thì bot cảnh báo ban quản lý một lần. Link
gửi sau mốc 5 phút trước giờ học được ghi lại cho GV ("Điều 22: Gửi link Zoom muộn"), chỉ là sự việc, không có số
tiền. Buổi đã hủy không có tin nào, buổi đổi giờ được theo dõi theo giờ mới, và bot khởi động lại không nhắn hay cảnh
báo lần thứ hai. Gửi link cố định của lớp thay GV có sẵn nhưng tắt cho tới khi cô trả lời câu hỏi về link cố định. Ở
chế độ thử, tin nhắn cho GV chỉ là bản nháp và chưa có cảnh báo; các lần gửi link muộn vẫn được ghi, đánh dấu "(nháp)".
<!-- en -->
New feature "Teacher checks" (starts in trial mode), the Zoom link part. For every lesson the bot looks for a Zoom link
from the GV, the TA or staff in the class's main group (a link from a parent does not count). With no link 15 minutes
before the lesson the bot sends the GV one direct message; with still none 5 minutes before, it alerts the management
once. A link posted after the 5-minute mark is recorded for the GV ("Điều 22: late Zoom link"), as a fact with no
amount. A cancelled lesson gets nothing, a moved lesson is watched at its new time, and a restart never sends the
message or the alert a second time. Posting the class's fixed link in the GV's place is built but off until the
question about fixed links is answered. In trial mode the GV's message is only a draft and no alert is raised; late
links are still recorded, marked "(draft)".
