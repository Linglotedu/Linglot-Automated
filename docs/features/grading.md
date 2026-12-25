# Chấm bài workbook / Workbook grading (grading)

Chấm ảnh, PDF Workbook học sinh gửi vào nhóm riêng theo [đáp án](answer-keys.md), đưa bài bút đỏ và điểm cho **nhóm giáo viên**.
Thầy cô xem rồi chuyển cho em, hoặc bảo Vinh gửi; Vinh không tự gửi bài đã chấm cho gia đình.

Quy định: BS-1 (Workbook), Điều 11.3, 14.3.

## Khi nào chạy

- 30 phút sau việc cuối (ảnh, đáp án, câu em trả lời): gửi nhóm giáo viên, ghi điểm. Mỗi em một tin; lời nhờ chuyển bài chỉ có ở tin đầu trong 12 giờ.
- Chữ không đọc được: để dấu **?**, không tính. Trang không đọc được: xem [ảnh mờ](submissions.md#lưu-ý). Bài em gửi từ trước khi Vinh vào nhóm riêng của em: để thầy cô, Vinh không tự chấm. Lớp được bật trả lời gia đình (`qa.answers`): hỏi em trước (tối đa 3 câu, chỉ câu mà em trả lời là biết đúng hay sai), chờ 12 giờ.
- Sau 2 giờ chưa thấy thầy cô gửi vào nhóm riêng: nhắc một lần (22:30–07:00 không nhắc và không tính giờ).

## Lệnh

Giáo viên, trợ giảng, ban quản lý (trả lời vào ảnh cũng được):

- "Minh câu 3 đúng, câu 5 sai; An 8,5" (item 3 right).
- "bài Minh để chị chấm tay", "B2.2 chấm xong chưa?" (grading status).
- "chấm bài này" kèm ảnh, rồi "gửi vào nhóm phụ huynh bạn Minh".
- Gia đình: "sao câu 3 em sai?"

## Lưu ý

- Chỉ chấm bài được giao; nộp sau khi tuần chốt thì không, trừ khi thầy cô tính.
- Kế hoạch không ghi trang vẫn chấm được: Vinh tìm xem ảnh là trang nào trong Workbook của lớp, nhờ số trang, đề bài in trên trang và so với ảnh trang sách. Không thấy thì hỏi thầy cô lớp có dùng sách khác không.
- AI chỉ đọc chữ, máy tính điểm thang 10. Bài nào bạn có làm cũng được cắt riêng, phóng to đọc lần hai rồi mới chấm; chữ bạn đã gạch bỏ không tính. Không chấm bài viết, bài tóm tắt.
- Bài không thấy bạn làm trong ảnh thì không tính điểm và hỏi thầy cô có giao không, mỗi bài hỏi một lần trong 7 ngày. Trang chỉ có bài đọc thì bỏ qua.
- Sách của lớp chưa có đáp án nào: bài được giữ lại, báo cho Tri, [nạp sách](../server.md#adding-a-book) xong là chấm.
- Đáp án sửa thì chấm lại; bài thầy cô đã sửa tay hoặc đã chuyển giữ nguyên.
- Không có đáp án (thầy cô xác nhận): tự giải từ phần in và nói rõ.
- Gia đình chỉ nghe điểm sau khi thầy cô đã chuyển bài.
- **Chấm giúp trong chat** (nhân viên, ban quản lý; tối đa 10 trang): không ghi điểm, chạy cả khi ở nháp. Thiếu đề hay đáp án thì dùng Workbook, Student's Book đang giữ, và khi biết là trang nào thì đọc lại ảnh kỹ như bài nộp; không có thì tự giải và nói rõ, hoặc hỏi. Bài nào để trống cả thì không tính và nói rõ.
- Bài chấm hiện ở nơi được nhờ. Vào nhóm của gia đình khi được bảo gửi (một câu là đủ, nhiều bạn một lần cũng được), hoặc khi nhờ ngay trong nhóm của chính em đó. Hỏi “trả bài chưa” thì Vinh trả lời, không gửi. Bài đã gửi rồi thì gửi nữa khi nghe “gửi lại”.
- “Cho xem lại bài của Minh” thì Vinh đưa đúng bản đã chấm, không ra điểm khác. “Chấm lại”, “đọc lại bài” thì Vinh đọc lại ảnh, vài phút sau bản mới vào nhóm giáo viên, điểm có thể khác; chưa xong thì Vinh nói là chưa xong. Bài đã trả cho học viên thì không chấm lại nữa, chỉ sửa từng câu.
- Một trang gửi thành hai ảnh vẫn là một trang: câu nào cũng chỉ tính một lần. Một ảnh chụp hai trang mở đôi thì chỉ đọc một lượt.
- Điểm và tên viết trên tờ giấy, không viết ra mặt bàn quanh tờ giấy. Vinh không viết nhận xét dưới bài: thầy cô tự viết, hoặc nhắn “nhận xét của Minh: …” để Vinh ghi vào.
- Hết ngân sách AI chấm bài: bài chờ, báo ban quản lý. AI ngừng hẳn: bài chờ đến khi có lại.
- AI lỗi khi thầy cô gửi ảnh vào nhóm riêng: coi mọi bài đang chờ của em là đã chuyển.
- Bài gửi lúc tính năng tắt không được chấm bù.

**Bộ chấm thử** (tốn phí AI, dữ liệu không đưa vào kho mã): `node apps/bot/dist/main.js grading-eval --folder <thư mục>`; mỗi trang một thư mục gồm ảnh sạch và `truth.json` (`level`, `page`, `items`: `exercise`, `item`, `answers`, `verdict`).

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `sendAfterMin` | 30 | Phút sau việc cuối thì gửi thầy cô |
| `returnReminderAfterMin` | 120 | Phút chưa chuyển thì nhắc |
| `childAnswerHours` | 12 | Giờ chờ em trả lời |
| `unsureBelow` | 0.8 | Đọc chắc dưới mức này thì hỏi |
| `strictSpelling` | true | Đúng chính tả tuyệt đối |
| `commentVoice` | none | Nhận xét dưới bài: `none` thầy cô tự viết, `persona` Vinh viết, `teacher` Vinh viết giọng giáo viên |
| `maxPdfPages` | 10 | Trang tối đa của một PDF |
