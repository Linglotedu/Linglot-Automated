---
kind: core
---
Khi ai đó trả lời duyệt một mã #A sau khi mã đã hết hạn, nhưng bot chưa kịp báo hết hạn, bot không còn báo "Đã duyệt"
và không làm việc đó nữa. Mã được tính là đã hết hạn; bot trả lời người duyệt rằng mã đã hết hạn lúc mấy giờ, chưa có gì
được gửi hay thay đổi, và nếu vẫn cần thì gõ lại lệnh để bot tạo yêu cầu duyệt mới. Mã còn được chuyển tiếp cho người
khác (chưa hết hẳn) thì vẫn nhận câu trả lời như cũ.
<!-- en -->
When someone approves an #A code after its deadline but before the bot has announced that it expired, the bot no longer
says "approved" and no longer carries the request out. The code counts as expired; the bot tells the person when it
expired, that nothing was sent or changed, and to type the command again for a new approval if it is still needed. A
code that would be passed on to another person (not finally expired) still takes the answer as before.
