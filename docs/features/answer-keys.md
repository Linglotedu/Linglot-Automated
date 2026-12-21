# Đáp án để chấm bài / Answer keys for grading (answer-keys)

## Mục đích

Vinh chấm Workbook theo đáp án của sách; chỉ khi thầy cô nói là không có đáp án thì Vinh mới tự giải. Trang nào được giao mà chưa có đáp án, Vinh hỏi **ngay** trong nhóm giáo viên
của lớp. Đáp án lưu theo **sách, Unit, trang, bài**, mọi lớp học cùng sách dùng chung, và không bao giờ gửi cho học sinh hay phụ huynh.

## Ai dùng

- Giáo viên và trợ giảng: gửi đáp án, sửa một câu, cho sách của lớp mình. Chuyên môn, ban quản lý: mọi sách.
- Cô Hà: gửi cả quyển đáp án một lần.
- Tính năng [grading](grading.md) đọc đáp án đã lưu.

## Khi nào chạy

**Hỏi đáp án.** Vinh thấy trang được giao từ: kế hoạch tuần, mục bài tập của báo cáo buổi học, hoặc tin của giáo viên trong nhóm chính ("Các em
làm Workbook trang 24 nhé"); và khi chấm gặp trang chưa có đáp án. Trong vòng một phút, nhóm giáo viên nhận một tin gộp các trang còn thiếu.
Mỗi trang chỉ hỏi một lần; [teacher-watch](teacher-watch.md) theo dõi tiếp, và thôi ngay khi có đáp án. Chưa biết lớp dùng sách nào thì hỏi
luôn.

**Không có đáp án.** Thầy cô của lớp, chuyên môn hoặc ban quản lý trả lời "không có đáp án", "ko có key", "em tự chấm đi", "cứ chấm đi":
trả lời vào tin hỏi, gắn thẻ, hay chỉ nhắn trong nhóm giáo viên đều được. Vinh nhận lời, thôi hỏi và thôi nhắc, tự giải rồi chấm
([grading.md](grading.md)). "Chưa có đáp án" thì không tính, Vinh vẫn chờ. Đáp án thật gửi sau (ảnh kèm chữ "đáp án") luôn thay bản tự
giải. Đáp án tự giải không hiện khi xem đáp án và không đếm vào số trang đã có đáp án.

**Nhận đáp án**

- **Ảnh trong nhóm giáo viên đang được hỏi**: gửi ảnh là đủ, không cần câu lệnh; không ghi trang cũng được nếu chỉ hỏi một trang. Các ảnh gửi
  liền nhau trong một phút đọc chung.
- **Ảnh kèm câu** "đáp án trang 24 sách B2": ở bất cứ đâu Vinh nhận lệnh.
- **Cả quyển**: tệp PDF (hoặc nhiều ảnh) kèm câu "đáp án cả sách B2" trong nhóm vận hành hoặc tin nhắn riêng. Vinh đọc từng trang, mỗi phút 10
  trang, tối đa `maxFilePages` trang, rồi hỏi **một lần**: bao nhiêu trang, Unit nào, bao nhiêu câu, tờ nào không đọc được. Trang không in số thì
  nối tiếp trang trước; không chắc thì nêu ra, không đoán. Trang đã có đáp án từ trước giữ nguyên.
- **Gõ tay**: "đáp án trang 24 bài 1: 1 went, 2 saw/seen".

## Theo quy định nào

- BS-1 (mục Workbook, Đáp án). Điều 11.3 và 14.3.

## Lệnh

| Việc | Ví dụ (tiếng Việt / English) | Ghi chú |
|---|---|---|
| Thêm từ ảnh, tệp (`key.add`) | "đáp án trang 24 sách B2", "đáp án cả sách B2" / "answer key page 24 book B2" | Không ghi sách thì lấy sách của lớp người gửi |
| Thêm gõ tay (`key.add`) | "đáp án trang 24 bài 1: 1 went, 2 saw/seen" / "answer key page 24 exercise 1: …" | "/" ngăn các đáp án cùng được chấp nhận |
| Sửa một câu (`key.fix`) | "bài 2 câu 3 là has gone"; "bài 3 câu 2 chấp nhận cả has gone"; "bỏ câu 4, không tính"; "bài 3 câu 2 là câu mở" / "exercise 3 item 2 is an open question" | Không ghi trang thì là đáp án người đó vừa thêm hoặc sửa trong 24 giờ |
| Không có đáp án (`key.none`) | "không có đáp án, em tự chấm đi", "trang 24 không có đáp án" / "no key, just mark it yourself" | Không ghi trang thì là các trang Vinh đang hỏi lớp đó |
| Xem (`key.show`) | "xem đáp án trang 24 sách B2" / "show answer key page 24 book B2" | Chỉ xem |
| Sách của lớp (`key.book`) | "lớp B2.2 dùng sách Prepare 6" / "class B2.2 uses book Prepare 6" | Trong nhóm giáo viên thì trả lời vào tin Vinh hỏi |

**Câu mở**: đáp án chỉ là mẫu ("Suggested answer"). Câu trả lời khác mẫu được đọc xem đúng nghĩa, đúng ngữ pháp không; xem
[grading.md](grading.md). Tên sách lạ không bao giờ tạo sách mới.

## Tin nhắn mẫu

`packs/linglot/templates/answer-keys/vi/ask.md` và `en/ask.md`, nhóm giáo viên, gắn thẻ giáo viên chính (`language.staff`):

> Cô Lan ơi, bài Workbook trang 24, 25 (Unit 5) lớp B1.9 em chưa có đáp án để chấm. Cô chụp trang đáp án gửi vào đây giúp em nhé.

> Cô Lan, I have no key to mark Workbook page 24, 25 (Unit 5) of B1.9. Could you please send a photo of the answer page here?

Bản đọc lại: "Đáp án trang 24 (Unit 5), sách Prepare 5: Bài 1: 1. went …". Cả quyển: "Em đọc xong đáp án sách Prepare 5 rồi ạ: 42 trang (4–60),
Unit 1 đến 6, 910 câu. …"

## Duyệt

Đáp án gõ tay, sửa một câu và sách của lớp thì Vinh ghi ngay. Đáp án đọc từ ảnh hay tệp thì chờ chính người gửi xem một lần và đồng ý, ngay nơi họ gửi: trong nhóm giáo viên hoặc nhóm vận hành trả lời "duyệt", trong tin nhắn riêng
trả lời "ok". Hết hạn sau 24 giờ. Bản nháp chưa duyệt thì sửa được từng câu ngay.

## Chế độ

Bắt đầu ở "nháp" (shadow): tin hỏi là bản nháp (bật lên sẽ hỏi thật), ảnh vẫn được đọc nhưng không lưu gì. "Cần duyệt" và "tự động" như nhau.

## Có thể sai ở đâu

- Ảnh mờ, nghiêng, thiếu: nói rõ và không lưu. Ảnh không phải đáp án gửi vào nhóm giáo viên mà không kèm lời: Vinh im lặng.
- Chưa biết sách của lớp thì chưa tự chấm được: Vinh cần tên sách trước.
- Số trang trong ảnh khác số trang đã ghi: hỏi lại.
- Hết chi phí AI tháng: nói một lần, có lại thì đọc tiếp.
- Lớp chưa có nhóm giáo viên: hỏi riêng giáo viên chính; không có ai thì báo nhóm vận hành.
- Cài đặt `books` ghi sách cho lớp thì câu "lớp … dùng sách …" không thay được; Vinh nói rõ.

## Tắt

Đặt chế độ của "answer-keys" về "tắt" ở mục Tính năng của Bảng điều khiển. Đáp án đã lưu vẫn được dùng để chấm; chỉ không hỏi, thêm, sửa nữa.

## Cài đặt

Phạm vi `answer-keys`: `books` (sách theo lớp hoặc trình độ, chỉ xem trên trang, Tri sửa); `photoMinutes` (10: ảnh gửi trước câu "đáp án …" bao lâu
vẫn đọc); `maxFilePages` (200: số trang tối đa đọc của một tệp).
