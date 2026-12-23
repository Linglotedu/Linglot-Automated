# Đáp án để chấm bài / Answer keys for grading (answer-keys)

## Mục đích

Vinh chấm Workbook theo đáp án của sách ([grading](grading.md)). Trang nào được giao mà chưa có đáp án, Vinh hỏi ngay trong nhóm giáo
viên của lớp. Đáp án lưu theo **sách, Unit, trang, bài**, mọi lớp cùng sách dùng chung, và không bao giờ gửi cho học sinh hay phụ huynh.

## Ai dùng

- Giáo viên, trợ giảng: gửi đáp án, sửa một câu, nói sách của lớp mình. Chuyên môn, ban quản lý: mọi sách; gửi cả quyển đáp án một lần.
- Tính năng grading đọc đáp án đã lưu.

## Khi nào chạy

**Hỏi đáp án.** Vinh biết trang được giao từ kế hoạch tuần, báo cáo buổi học hoặc lời giáo viên trong nhóm chính, và khi chấm gặp trang
chưa có đáp án. Nhóm giáo viên nhận một tin gộp các trang còn thiếu; mỗi trang hỏi một lần, [teacher-watch](teacher-watch.md) theo dõi
tiếp. Chưa biết lớp dùng sách nào thì hỏi luôn.

**Không có đáp án.** Thầy cô, chuyên môn hoặc ban quản lý nói là không có đáp án và bảo Vinh tự chấm: Vinh hiểu theo ý câu nói, thôi hỏi
và tự giải rồi chấm. "Chưa có" thì Vinh vẫn chờ. Đáp án thật gửi sau luôn thay bản tự giải.

**Nhận đáp án.**
- Ảnh trong nhóm giáo viên đang được hỏi: gửi ảnh là đủ; các ảnh gửi liền nhau trong một phút đọc chung.
- Ảnh kèm câu "đáp án trang 24 sách B2": ở bất cứ đâu.
- Cả quyển: PDF hoặc nhiều ảnh kèm "đáp án cả sách B2" trong nhóm điều hành hay tin riêng. Vinh đọc từng trang (tối đa `maxFilePages`),
  rồi báo một lần: bao nhiêu trang, Unit nào, bao nhiêu câu, tờ nào không đọc được. Trang đã có đáp án giữ nguyên.
- Gõ tay: "đáp án trang 24 bài 1: 1 went, 2 saw/seen".

## Theo quy định nào

BS-1 (mục Workbook, Đáp án). Điều 11.3 và 14.3.

## Lệnh

| Việc | Ví dụ (tiếng Việt / English) |
|---|---|
| Thêm (`key.add`) | "đáp án trang 24 sách B2", "đáp án trang 24 bài 1: 1 went, 2 saw/seen" / "answer key page 24 book B2" ("/" ngăn các đáp án cùng được chấp nhận) |
| Sửa một câu (`key.fix`) | "bài 2 câu 3 là has gone", "bỏ câu 4, không tính", "bài 3 câu 2 là câu mở" / "exercise 3 item 2 is an open question" |
| Không có đáp án (`key.none`) | "không có đáp án, em tự chấm đi" / "no key, just mark it yourself" |
| Xem (`key.show`, chỉ đọc) | "xem đáp án trang 24 sách B2" / "show answer key page 24 book B2" |
| Sách của lớp (`key.book`) | "lớp B2.2 dùng sách Prepare 6" / "class B2.2 uses book Prepare 6" |
| Giữ sách (`book.keep`) | gửi tệp PDF cả quyển kèm "đây là sách Workbook Prepare 5" / "this is the Prepare 5 workbook, keep it" |
| Đang giữ sách nào (`book.list`, chỉ đọc) | "em đang có sách nào rồi" / "which books do you have" |

**Giữ sách.** Gửi một lần, giữ mãi (tối đa 300 MB, 450 trang; không bị xóa sau 30 ngày như ảnh và tệp khác). Vinh vẽ ra từng trang, đọc số
trang in trên đó rồi báo đọc xong, có bao nhiêu trang. Gửi lại cùng tên thì bản mới thay bản cũ. Gửi trong nhóm giáo viên của lớp chưa có sách
thì lớp đó dùng sách này. Sách nằm ở `data/media/kept/books`, đi kèm bản sao lưu có ảnh.
Trên Bảng điều khiển, trang **Sách** (`/sach`) làm được cùng việc đó: tải PDF lên, chọn hoặc đổi sách của từng lớp, xem từng trang, xem đáp án đã lưu, đổi tên, xóa.

**Đáp án in trong sách.** Vinh xem qua từng trang sách đang giữ một lần: trang thuộc Unit nào, có bài gì, có in đáp án không (phần đáp án
Workbook ở cuối sách giáo viên, ô "Answers" cạnh trang Student's Book). Trang Workbook nào cần mà chưa có đáp án thì Vinh chép từ sách ra
rồi lưu như đáp án thường, không hỏi thầy cô; thầy cô vẫn sửa được từng câu. Sách không in thì mới hỏi trong nhóm. Sách vừa gửi còn đang xem
qua thì chờ tối đa 30 phút rồi mới hỏi. Đáp án Student's Book giữ riêng, không lẫn với trang Workbook cùng số.

**Câu mở**: đáp án chỉ là mẫu; câu trả lời khác mẫu được đọc xem đúng nghĩa, đúng ngữ pháp không. Tên sách lạ không bao giờ tạo sách mới.

## Tin nhắn mẫu

`packs/linglot/templates/answer-keys/` (`ask`, nhóm giáo viên, gắn thẻ giáo viên chính, `language.staff`): "Cô Lan ơi, bài Workbook trang
24, 25 (Unit 5) lớp B1.9 em chưa có đáp án để chấm. Cô chụp trang đáp án gửi vào đây giúp em nhé." / "Cô Lan, I have no key to mark
Workbook page 24, 25 (Unit 5) of B1.9. Could you please send a photo of the answer page here?"

## Duyệt

Đáp án gõ tay, sửa một câu và sách của lớp ghi ngay. Đáp án đọc từ ảnh hay tệp được đọc lại cho chính người gửi, chờ họ đồng ý ngay nơi
họ gửi (24 giờ); bản chưa duyệt sửa được từng câu.

## Chế độ

Bắt đầu ở "nháp": tin hỏi là bản nháp, ảnh vẫn được đọc nhưng không lưu gì.

## Có thể sai ở đâu

- Ảnh mờ, nghiêng, thiếu: nói rõ, không lưu. Ảnh không phải đáp án gửi không kèm lời: Vinh im lặng.
- Số trang trong ảnh khác số trang đã nói: hỏi lại.
- Hết chi phí AI tháng: nói một lần, có lại thì đọc tiếp.
- Lớp chưa có nhóm giáo viên: hỏi riêng giáo viên chính; không có ai thì báo nhóm điều hành.
- Cài đặt `books` đã ghi sách cho lớp thì câu "lớp … dùng sách …" không thay được; Vinh nói rõ.

## Tắt

Đặt chế độ của "answer-keys" về "tắt" ở mục Tính năng của Bảng điều khiển. Đáp án đã lưu vẫn được dùng để chấm.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `books` | | Sách theo lớp hoặc trình độ (chỉ xem, Tri sửa) |
| `photoMinutes` | 10 | Ảnh gửi trước câu "đáp án …" bao lâu vẫn đọc |
| `maxFilePages` | 200 | Số trang tối đa đọc của một tệp |
