---
kind: core
---
Khi Zalo từ chối gửi tin, bot chỉ ngừng gửi hết khi các lần từ chối liên tiếp đến từ ít nhất ba nhóm hay người khác nhau;
hai nhóm tự từ chối vì lý do riêng không còn làm bot im lặng. Khi đã ngừng, bot không cần khởi động lại nữa: sau 30 phút
bot thử gửi một tin vào nhóm điều hành; gửi được thì bot gửi lại như thường và báo Tri, bị từ chối thì bot thử lại thưa
dần mà không báo động lặp lại. Gõ "tiếp tục gửi" rồi duyệt mã #A cũng cho bot gửi lại ngay. Đèn trên trang Trạng thái và
cảnh báo nói rõ các cách này.
<!-- en -->
When Zalo refuses messages, the bot stops sending everything only when the refusals in a row come from at least three
different groups or people; two chats refusing for their own reasons no longer silence the bot. Once stopped, it no
longer needs a restart: after 30 minutes it tries one message to the control group; if it goes through, the bot sends as
usual and tells Tri, and if it is refused, the bot tries again less often without repeating the alert. Typing "resume
sending" and approving the #A code also lets the bot send again at once. The light on the Status page and the alert say
how.
