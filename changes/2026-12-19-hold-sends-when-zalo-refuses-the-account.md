---
kind: core
---
Khi Zalo từ chối ba tin liên tiếp ở ít nhất hai nhóm khác nhau (dấu hiệu tài khoản Linglot đang bị chặn hay hạn chế), bot ngừng gửi mọi tin, không thử lại, gửi một cảnh báo nghiêm trọng cho Tri và hiện đèn đỏ "Gửi tin: đã ngừng hết" trên trang Trạng thái. Bot chỉ gửi lại sau khi được khởi động lại. Trước đây bot cứ thử lại mỗi vài phút, làm tài khoản dễ bị khoá hơn.
<!-- en -->
When Zalo refuses three messages in a row in at least two different groups (a sign that the Linglot account is blocked or restricted), the bot stops sending anything, does not retry, sends Tri one critical alert and shows a red "Sending: everything stopped" light on the Status page. It sends again only after a restart. Until now it kept retrying every few minutes, which made a lock of the account more likely.
