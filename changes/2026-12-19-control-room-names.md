---
kind: fix
---
Mục "Người và vai trò" hiện các dòng trống, không có tên, vì Zalo chỉ trả mã thành viên. Giờ bot hỏi Zalo tên từng người; nếu vẫn không có tên thì hiện tên trong tin nhắn gần nhất của người đó, rồi mới đến mã số.
<!-- en -->
"People and roles" showed blank rows with no names, because Zalo returns only member IDs. The bot now asks Zalo for each person's name; if there is still none, it shows the name from that person's latest message, and only then the ID.
