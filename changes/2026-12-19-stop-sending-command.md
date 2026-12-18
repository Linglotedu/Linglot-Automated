---
kind: core
---
Lệnh mới cho ban quản lý: "dừng gửi" (tiếng Anh "stop sending") dừng ngay mọi tin bot đang gửi, kể cả đợt gửi hàng
loạt đang chạy, và báo mỗi đợt đã tới bao nhiêu nhóm. Không cần duyệt, vì dừng là hướng an toàn. Khi đang dừng, bot chỉ
gửi vào nhóm điều hành và nhắn riêng cho ban quản lý; "trạng thái" ghi rõ "Đang dừng gửi". "Tiếp tục gửi" ("resume
sending") cho bot gửi lại, nhưng phải được ban quản lý duyệt bằng mã #A. Trước đây một đợt gửi đã duyệt thì không ai dừng
được.
<!-- en -->
A new command for the management: "dừng gửi" ("stop sending") stops at once everything the bot is sending, a running
broadcast included, and says how many groups each broadcast had reached. It needs no approval, because stopping is the
safe direction. While stopped, the bot writes only to the control group and in direct messages to the management;
"status" says "Sending is stopped". "Tiếp tục gửi" ("resume sending") lets the bot send again, but only after the
management approves it with an #A code. Before, nobody could stop a broadcast once it was approved.
