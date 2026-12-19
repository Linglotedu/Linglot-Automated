---
kind: core
---
Bot mới cài nay trả lời lệnh ngay. "Phòng điều khiển", "Sổ nhóm Zalo" và "Bảo trì tự động" chỉ gửi cho ban quản lý
(nhóm điều hành, nhóm thử nghiệm, tin nhắn cho ban quản lý, báo động Telegram), nên bắt đầu ở mức "tự động" thay vì
"nháp". Trước đây gõ "trạng thái" trong nhóm điều hành thì bot chỉ soạn nháp và không nói gì, như bị hỏng. Gửi thông
báo vẫn cần ban quản lý duyệt (#A), giai đoạn thử vẫn chỉ gửi vào nhóm thử nghiệm, giờ im lặng vẫn áp dụng. Tính năng
gửi cho phụ huynh, học viên hay nhân viên vẫn bắt đầu ở mức "nháp". Mức cô đã tự chọn trên trang Tính năng được giữ.

Sửa thêm một lỗi: mỗi lần cập nhật, bước tự kiểm tra và cập nhật cơ sở dữ liệu ghi nhầm giới hạn gửi của bản thử
(6 tin mỗi phút, 20 giây giữa hai tin, 3 tin mỗi 10 phút vào một nhóm) vào cài đặt của máy thật, nên bot gửi chậm hơn
mức đã định. Nay hai bước đó không ghi gì vào cài đặt, và lần chạy đầu tiên của bản này xóa các giới hạn thử còn sót
lại. Giới hạn do người sửa trên trang Cài đặt được giữ nguyên.
<!-- en -->
A new install now answers commands at once. "Control room", "Group registry" and "Automatic maintenance" only write to
the management (the control group, the test group, messages to the management, Telegram alerts), so they start at
"automatic" instead of "drafts". Before, typing "status" in the control group only made a draft and the bot said
nothing, as if it were broken. Announcements still need the management's approval (#A), the trial phase still sends to
the test group only, and quiet hours still apply. Features that write to families or staff still start at "drafts". A
level someone already chose on the Features page is kept.

One more fix: on every update, the self-test and the database update stored the small test sending limits (6 messages a
minute, 20 seconds between two messages, 3 messages to one group in 10 minutes) in the real machine's settings, so the
bot sent more slowly than intended. Those steps now store nothing in the settings, and the first start of this version
removes the test limits left behind. Limits a person changed on the Settings page are kept.
