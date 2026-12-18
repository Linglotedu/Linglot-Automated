---
kind: core
---
Khi duyệt bằng mã #A, bot nay bỏ qua tên bot, lời gọi @Linglot và các tiếng lễ phép quanh chữ duyệt: "@Linglot #A1 ok
ạ", "dạ #A1 đồng ý", "#A1 ok nhé cô" đều là duyệt. Chữ duyệt vẫn phải đúng y danh sách: "#A1 ok nhưng đổi giờ" hay
"#A1 ok à" vẫn chưa duyệt. Khi chưa duyệt, bot nói rõ cần gõ gì: "Gõ '#A1 ok' để duyệt hoặc '#A1 không' để từ chối."
<!-- en -->
When approving with an #A code, the bot now ignores its own name, an @Linglot mention and polite words around the
approval word: "@Linglot #A1 ok ạ", "dạ #A1 đồng ý", "#A1 ok nhé cô" all approve. The approval word itself must still be
exactly one from the list: "#A1 ok nhưng đổi giờ" or "#A1 ok à" still do not approve. When it does not approve, the
bot says exactly what to type: "Type '#A1 ok' to approve or '#A1 no' to reject."
