# Đáp án để chấm bài / Answer keys (answer-keys)

Lưu đáp án Workbook để [grading](grading.md) chấm, và biết lớp nào dùng sách nào. Đáp án theo sách, Unit, trang, bài; các lớp cùng
sách dùng chung; không bao giờ gửi cho học sinh hay phụ huynh.

Quy định: BS-1 (Workbook, Đáp án), Điều 11.3, 14.3.

## Khi nào chạy

- Trang được giao chưa có đáp án: hỏi nhóm giáo viên của lớp, mỗi trang một lần; ngoài giờ yên lặng và ngày nghỉ, cách tin gần
  nhất vào nhóm ít nhất 1 giờ (BS-8).
- Khi có người gửi đáp án của một trang (ảnh hoặc gõ tay).

## Lệnh

- "đáp án trang 24 bài 1: 1 went, 2 saw/seen" (answer key page 24).
- "bài 2 câu 3 là has gone", "không có đáp án, em tự chấm đi" (no key, mark it yourself).
- "lớp B2.2 dùng sách Prepare 6"; "em đang có sách nào rồi" (which books do you have).

## Lưu ý

- Đáp án gõ tay, sửa câu ghi ngay; đọc từ ảnh, tệp thì chờ người gửi đồng ý (24 giờ).
- "Không có đáp án" thì Vinh tự giải; "chưa có" thì chờ. Đáp án thật gửi sau thay bản tự giải. "Tự chấm đi" cho bài đã chấm là [chấm lại](grading.md).
- **Sách mới và cả quyển đáp án thì gửi cho Tri**, không gửi cho Vinh: Tri chuẩn bị, kiểm tra rồi [nạp](../server.md#adding-a-book).
  Gửi cho Vinh thì Vinh chỉ nói vậy, không mở: tệp đáp án quá 10 trang, tệp khác quá 40 trang.
- Trang có đáp án trong sách đã nạp thì dùng luôn, không hỏi.
- Lớp mới dùng sách của trình độ (`books`). Lớp dùng sách khác: nói như trên, hoặc chọn ở trang **Sách** (`/sach`) trên Bảng điều
  khiển. Trình độ không có sách chung (IELTS): hỏi nhóm giáo viên một lần.
- Ảnh mờ, lệch số trang: hỏi lại, không lưu.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `books` | A2: Prepare 2, B1: Prepare 4, B2: Prepare 6, C1: Prepare 8 | Sách của từng trình độ (chỉ xem) |
| `photoMinutes` | 10 | Ảnh gửi trước câu "đáp án …" bao lâu vẫn đọc |
| `maxFilePages` | 10 | Số trang tối đa của một tệp đáp án |
