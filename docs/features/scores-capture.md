# Ghi điểm / Scores capture (scores-capture)

Vinh ghi điểm từ ảnh chụp TAK12, Shadowing của học viên và từ điểm thầy cô gõ.

Quy định: Điều 14.4, 16; Quy trình trợ giảng 7.

## Khi nào chạy

- Ảnh chụp do [nhận bài nộp](submissions.md) chuyển sang, đọc trong vòng một phút, mỗi ảnh một lần.
- Điểm gõ: ghi ngay khi nhắn và đọc lại cho người nhắn.
- Ảnh, tệp thầy cô gửi kèm lời nhờ ghi điểm: danh sách của K12, web LINGLOT thì ghi như khi [gửi vào nhóm vận hành](results-import.md), nêu cả bạn chưa nộp; ảnh điểm khác thì ghi các điểm Vinh đọc được. Tên nào Vinh hỏi lại thì trả lời "đúng rồi" là đủ, không phải gõ lại điểm.

## Lệnh

Giáo viên, trợ giảng của lớp và ban quản lý.

- "Shadowing B2.2: Minh 95, An 80"
- "Workbook B2.2 tuần trước: Minh 8, An 7,5" (last week's workbook); tuần nói thế nào cũng được ("tuần rồi", "tuần 21-27/12")
- [ảnh] "em ghi điểm Shadowing lớp B2.2 trong ảnh này nhé" (the scores in this picture)
- TAK12: số câu đúng trên số câu giao, ví dụ "An 18/20".

Loại: Workbook và bài viết (thang 10), TAK12, Shadowing (thang 100), bài kiểm tra (thang 10).

## Lưu ý

- Chỗ rõ thì ghi ngay, chỉ hỏi lại chỗ chưa rõ: tên lạ hoặc trùng, điểm ngoài thang, một bạn hai điểm. Con số phải có người viết ra trong nhóm đó, hoặc nằm trong ảnh, tệp vừa gửi.
- Không nêu tuần thì là tuần có loại bài đó. Tuần này và tuần trước đều có: từ thứ 2 đến thứ 5 là tuần trước, trừ khi bài tuần này đã đến hạn hoặc bạn đó đã nộp; từ thứ 6 là tuần này. Gửi lại thì ghi đè.
- Điểm gõ không bao giờ bị điểm đọc từ ảnh thay.
- Mức TAK12 (trên 20 câu, bài khác theo tỷ lệ): từ 18 Rất tốt, 15 Tốt, 10 Khá, 7 Đạt.
- Bài nộp sau khi tuần đã chốt không được tính điểm.
- Ảnh không đọc được thì không ghi gì và chưa báo ai. AI ngừng hẳn thì ảnh chờ tới 3 ngày.
- Ghi điểm cả ở "nháp".

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `visionPages` | 2 | Số ảnh kết quả tối đa đọc mỗi lần nộp (theo lớp) |
