# Workbook làm trên study.linglot.vn / Workbook on study.linglot.vn (homework-site)

Lớp làm Workbook trên trang bài tập (study.linglot.vn) thì Vinh hỏi trang đó: thầy cô đã giao bài nào, bạn nào nộp, điểm lần đầu. Trang đó tự chấm. Vinh chỉ nhắn khi thầy cô bảo gửi link; [nhắc bài](nudges.md), [bảng thống kê](weekly-stats.md) và câu trả lời của Vinh tự lấy theo.

Quy định: BS-2.

## Khi nào chạy

- Mười phút một lần, cho mọi lớp trong một lần hỏi (bài có hạn từ ba tuần trước đến một tháng sau).
- Hỏi thêm ngay trước khi nhắc bài, trước khi làm bảng và khi có người hỏi về lớp hay học viên.

## Hỏi Vinh

Thầy cô hỏi "B2.11 làm bài tới đâu rồi" (how far is B2.11): Vinh nói ai nộp rồi và được mấy điểm, ai đang làm dở và được bao nhiêu câu, ai chưa mở bài. Hỏi một bạn thì thêm bạn đó làm khoảng bao nhiêu phút. Hỏi các lớp nói chung thì mỗi lớp một dòng.

"Minh yếu phần nào, dạo này lên hay xuống", "lớp B2.11 hay sai phần nào nhất" (what is Minh weak at; what does the class get wrong most): Vinh mở trang ra xem lúc đó (`site.open`). Một bạn: điểm từng bài, so với lớp, lên hay xuống, phần mạnh phần yếu kèm số câu đúng, thói quen đáng chú ý, Sổ câu sai, bài vừa nộp sai những câu nào (nhiều nhất mười câu), và kết quả ở lớp trước. Cả lớp: phần cả lớp hay sai và mỗi bạn một dòng. "Bốn tuần nay" thì chỉ tính bốn tuần. Lời nhận xét là của trang, giống mục "Tiến bộ" ở teach.linglot.vn; Vinh không tự tính. Chỉ thầy cô của lớp và ban quản lý hỏi được; kết quả kiểm tra đầu vào không có trong đó.

"Kiểm tra giữa kỳ lớp B2.11 thế nào" (how did the test go): Vinh nói điểm từng bạn, trung bình, và bạn nào không nộp.

"Vinh gửi link bài tập cho các nhà lớp B2.11 giúp cô", "ghim link cho nhà An, Minh" (send or pin the families' links): Vinh đọc lại danh sách và câu sẽ ghim, chờ "đúng", rồi ghim lên đầu nhóm riêng của từng bạn link vào thẳng bài của bạn đó. Nhà nào mới có link này trong tin thì chỉ ghim thêm. Thầy cô của lớp và ban quản lý bảo được.

## Lưu ý

- Link là một ghi chú được ghim. Nhóm nào không cho thành viên ghim thì link vào đó thành tin thường; gửi xong cả đợt, Vinh báo một câu ở nơi đã nhờ là những nhóm nào. Trưởng nhóm bật cho thành viên ghim, hoặc cho Linglot làm phó nhóm, rồi bảo Vinh ghim lại.
- Nhà nào có đúng link này ghim ở đầu nhóm rồi thì Vinh bỏ qua; mất link thì bảo "gửi lại". Bạn chưa có nhóm riêng hoặc chưa có trên trang thì Vinh nói tên.
- Link có mã PIN bên trong: đổi PIN thì link cũ hết dùng. Bảo gửi lần nữa là Vinh sửa luôn ghi chú đang ghim, không thêm cái thứ hai. Lớp còn dùng chung một PIN thì Vinh khuyên bỏ PIN chung trước. Vinh nhớ đã ghim ở đâu, không lưu link ở đâu ngoài lời đã gửi.
- Nhà nào đã nhận link thì tin [nhắc bài](nudges.md) nói rõ Workbook làm trên trang.
- Từ tuần có bài đầu tiên trên trang, Workbook của lớp là bài giao trên trang; kế hoạch trong file lớp vẫn là nơi lấy các bài khác. Tuần nào không giao gì trên trang thì không ai bị nhắc Workbook.
- Điểm là điểm lần làm đầu. Thầy cô cho làm lại từ đầu thì điểm cũ mất, bạn đó lại là chưa nộp. Điểm thầy cô nói với Vinh thì được giữ.
- Bài kiểm tra trên trang: Vinh chỉ biết bài đã mở điểm, và chỉ nói với thầy cô, ban quản lý khi được hỏi. Không nhắc, không đưa vào bảng tuần, không nói với gia đình.
- Trang không trả lời quá 30 phút: Vinh không nhắc Workbook của các lớp đó, bảng ghi chú là cột Workbook có thể thiếu.
- Bạn có trong danh sách lớp mà không có trên trang thì không bị nhắc Workbook. Bạn thầy cô tự thêm trên trang được nhận ra theo tên; tên không khớp ai thì bỏ qua và ghi vào nhật ký.
- Ảnh Workbook gửi vào nhóm riêng vẫn được [nhận](submissions.md), nhưng không thay điểm trên trang.
- Chưa có khóa thì Vinh không hỏi trang nào. Khóa `HOMEWORK_SITE_KEY` do chương trình tạo, lưu bằng `secret set` ([server](../server.md#day-to-day)).

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `url` | https://study.linglot.vn | Địa chỉ trang bài tập |
