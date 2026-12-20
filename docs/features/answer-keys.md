# Đáp án để chấm bài / Answer keys for grading (answer-keys)

## Mục đích

Vinh chấm Workbook theo đáp án của sách, không tự giải bài. Đáp án do giáo viên gửi một lần cho mỗi trang sách (ảnh trang
đáp án trong sách giáo viên, hoặc gõ tay), Vinh đọc lại thành danh sách đánh số để giáo viên trả lời "ok" rồi mới lưu. Đáp
án lưu theo **sách + trang + bài**, mọi lớp học cùng sách dùng chung. Trang nào tính năng chấm bài gặp mà chưa có đáp án,
lớp nào chưa biết dùng sách nào, Vinh hỏi giáo viên của lớp mỗi ngày một tin.

## Ai dùng

- GV (của bất kỳ lớp nào: đáp án thuộc về sách), chuyên môn, BQL: thêm đáp án, sửa một câu, ghi sách của lớp.
- TA: chỉ xem đáp án đã lưu.
- Học viên, phụ huynh: không dùng. Ảnh học viên gửi trong nhóm riêng không bao giờ thành đáp án.
- Tính năng "chấm bài" (Task 5 của Giai đoạn 3) đọc đáp án đã duyệt (`keys.forPage`) và báo trang còn thiếu (`key.missing`).
- Bộ chấm thử (lệnh `grading-eval` trên máy PC, xem [grading.md](grading.md)) không dùng đáp án đã lưu: mỗi trang của bộ chấm
  thử mang đáp án và cách giáo viên chấm trong `truth.json` của nó.

## Khi nào chạy

- **Khi GV gửi ảnh trang đáp án** kèm câu "Đáp án trang 24 sách B2 nhé" (ảnh trong cùng tin, hoặc tin ngay trước trong
  vòng `photoMinutes` phút): AI tầng nhìn ảnh đọc trang theo khuôn `packs/linglot/prompts/key-extract.v1.md` (số trang, các
  bài, các câu, các đáp án được chấp nhận). Câu không đọc rõ thì bỏ trống và Vinh nói rõ câu nào để giáo viên nhắn thêm.
  Mỗi lần một ảnh, một trang.
- **Khi GV gõ đáp án**: "đáp án trang 24 bài 1: 1 went, 2 saw/seen" (nhiều bài: "đáp án trang 24: bài 1: 1 went; bài 2: 1 a").
- **Mỗi ngày lúc `askAt` (08:00)**: mỗi GV nhận một tin liệt kê các trang còn thiếu đáp án của sách lớp mình, và các lớp chưa
  biết dùng sách nào. Mỗi trang (mỗi lớp) chỉ hỏi một lần; trang đã có đáp án trước giờ hỏi thì bỏ qua.

## Theo quy định nào

- Điều 11.3 và Điều 14.3: chấm, chữa, trả bài đúng hạn (Chủ nhật).
- Thiết kế tính năng §5.1 "Answer keys" (`docs/archive/2026-12-18-feature-architecture.md`); kế hoạch Giai đoạn 3, Task 4
  (`docs/plans/2026-12-20-phase-3-grading.md`).

## Lệnh

| Việc | Ví dụ (tiếng Việt / English) | Ai | Ghi chú |
|---|---|---|---|
| Thêm đáp án từ ảnh (`key.add`) | "Đáp án trang 24 sách B2 nhé" kèm ảnh / "answer key page 24 book B2" | GV, chuyên môn, BQL | Không ghi sách thì lấy sách của lớp người gửi (khi các lớp đó cùng một sách). Không có ảnh thì Vinh cho xem đáp án đã lưu của trang đó. |
| Thêm đáp án gõ tay (`key.add`) | "đáp án trang 24 bài 1: 1 went, 2 saw/seen" / "answer key page 24 exercise 1: 1 went, 2 saw" | GV, chuyên môn, BQL | "/" ngăn các đáp án cùng được chấp nhận. Phải có số bài. |
| Sửa bản nháp trước "ok" (`key.fix`) | "bài 2 câu 3 là has gone" / "exercise 2 item 3 is has gone" | người gửi đáp án | Trong tin nhắn riêng: sửa ngay câu đó, gửi lại danh sách; "ok" lưu bản đã sửa. |
| Sửa đáp án đã lưu (`key.fix`) | "Bài 3 câu 2 chấp nhận cả 'has gone'"; "bỏ câu 4, không tính"; "trang 24 sách B2 bài 2 câu 3 là went" / "exercise 3 item 2 also accept has gone"; "drop item 4, not scored" | GV, chuyên môn, BQL | Không ghi trang thì là đáp án người đó vừa thêm hoặc sửa trong 24 giờ. Vinh đọc lại thay đổi qua tin nhắn riêng, "ok" mới sửa. Đáp án cũ được giữ cho bài đã chấm; bài đang chờ duyệt được chấm lại. |
| Xem đáp án (`key.show`) | "xem đáp án trang 24 sách B2" / "show answer key page 24 book B2" | GV, TA, chuyên môn, BQL | Chỉ xem. Hỏi trong nhóm của gia đình thì trả lời qua tin nhắn riêng. |
| Ghi sách của lớp (`key.book`) | "lớp B2.2 dùng sách Prepare 6" / "class B2.2 uses book Prepare 6" | GV của lớp, chuyên môn, BQL | Câu trả lời cho "Lớp B2.2 dùng sách nào ạ?". Đọc lại, "ok" mới ghi. |

Tên sách phải là sách đang dùng (cài đặt `books`, sách GV đã ghi cho lớp, hoặc sách đã có đáp án; không phân biệt hoa thường,
dấu, khoảng trắng), hoặc mã lớp, trình độ ("B2.2", "B2") để lấy sách của lớp đó. Tên lạ không bao giờ tạo sách mới: Vinh
trả lời "Em chưa biết sách “…”" và chỉ cách ghi sách cho lớp trước.

## Tin nhắn mẫu

Bản đọc lại (tin nhắn riêng cho người gửi, ngôn ngữ theo `language.staff`), ví dụ:

```
Đáp án trang 24, sách B2:
Bài 1
1. went
2. saw / seen
Thầy cô trả lời “ok” thì em lưu; sai câu nào thì nhắn, ví dụ “bài 2 câu 3 là has gone”.
```
```
Answer key, page 24, book B2:
Exercise 1
1. went
2. saw / seen
Reply “ok” and I will store it; to change one, write e.g. “exercise 2 item 3 is has gone”.
```

Câu hỏi mỗi ngày (`packs/linglot/templates/answer-keys/vi/ask.md` và `en/ask.md`, tin nhắn riêng cho GV):

```
Em cần đáp án để chấm bài:
- sách B2, trang 24 (lớp B2.2)
Thầy cô chụp trang đáp án trong sách giáo viên gửi em kèm câu “đáp án trang 24 sách B2” (hoặc gõ đáp án) giúp em nhé. Em đọc lại để thầy cô trả lời “ok” rồi mới lưu.
Lớp B1.7 dùng sách nào ạ?
Thầy cô trả lời “lớp B1.7 dùng sách …” giúp em nhé.
```

## Duyệt

Mọi việc lưu hoặc sửa đều chờ "ok" của chính người gửi (mã #A, trong tin nhắn riêng, hết hạn sau 24 giờ): thêm đáp án, sửa
đáp án đã lưu, ghi sách của lớp. Riêng sửa bản nháp trong tin nhắn riêng thì sửa ngay, vì "ok" của bản nháp vẫn còn chờ.

## Chế độ

Bắt đầu ở "nháp" (shadow): Vinh vẫn đọc ảnh và trả lời bản đọc lại có ghi "(Chế độ thử: chưa lưu gì.)", không lưu gì, không
mở yêu cầu duyệt; tin hỏi mỗi ngày là bản nháp (và trang đó sẽ được hỏi thật khi bật). "Cần duyệt" và "tự động" như nhau:
việc lưu luôn chờ "ok" của người gửi.

## Có thể sai ở đâu

- Ảnh mờ, nghiêng, thiếu, không phải ảnh, nhiều ảnh một lần, hết phần chi phí AI tháng này: Vinh nói rõ và không lưu gì;
  giáo viên gửi lại hoặc gõ tay.
- Số trang trong ảnh khác số trang giáo viên ghi: Vinh hỏi lại, không lưu.
- Lớp không có GV trong danh sách lớp: trang thiếu của lớp đó không hỏi được ai (ghi vào nhật ký); ban quản lý thêm GV.
- Cài đặt `books` ghi sách cho lớp thì câu "lớp … dùng sách …" không thay được; Vinh nói rõ và nhờ sửa cài đặt.

## Tắt

Đặt chế độ của "answer-keys" về "tắt" ở mục Tính năng của Bảng điều khiển. Đáp án đã lưu vẫn còn và tính năng chấm bài
vẫn dùng; chỉ không thêm, sửa, hỏi được nữa.

## Cài đặt

Phạm vi `answer-keys` (mặc định trong `packs/linglot/config/defaults.yaml`):

- `books` (trống): sách của từng lớp hoặc trình độ, ví dụ `{ "B2": "B2 Student's Book", "B2.2": "Prepare 6" }`. Chỉ xem trên
  trang (Tri sửa).
- `askAt` (08:00): giờ hỏi GV các trang còn thiếu đáp án.
- `photoMinutes` (10): ảnh gửi trước câu "đáp án trang …" bao lâu thì vẫn được đọc.
