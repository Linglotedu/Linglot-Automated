# Ghi điểm / Scores capture (scores-capture)

Vinh ghi điểm từ ảnh chụp TAK12, Shadowing của học viên và từ điểm thầy cô gõ.

Quy định: Điều 14.4, 16; Quy trình trợ giảng 7.

## Khi nào chạy

- Ảnh chụp do [nhận bài nộp](submissions.md) chuyển sang, đọc trong vòng một phút, mỗi ảnh một lần.
- Điểm gõ: ghi ngay khi nhắn và đọc lại cho người nhắn.

## Lệnh

Giáo viên, trợ giảng của lớp và ban quản lý.

- "Shadowing B2.2: Minh 95, An 80"
- "Workbook B2.2 tuần trước: Minh 8, An 7,5" (last week's workbook)
- TAK12: số câu đúng trên số câu giao, ví dụ "An 18/20".

Loại: Workbook và bài viết (thang 10), TAK12, Shadowing (thang 100), bài kiểm tra (thang 10).

## Lưu ý

- Không rõ tên hoặc điểm ngoài thang thì hỏi lại và không ghi cả danh sách đó. Con số phải do chính người nhắn nói.
- Không nêu tuần thì là tuần gần nhất có loại bài đó. Gửi lại thì ghi đè.
- Điểm gõ không bao giờ bị điểm đọc từ ảnh thay.
- Mức TAK12 (trên 20 câu, bài khác theo tỷ lệ): từ 18 Rất tốt, 15 Tốt, 10 Khá, 7 Đạt.
- Bài nộp sau khi tuần đã chốt không được tính điểm.
- Ảnh không đọc được thì không ghi gì và chưa báo ai. AI ngừng hẳn thì ảnh chờ tới 3 ngày.
- Ghi điểm cả ở "nháp".

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `visionPages` | 2 | Số ảnh kết quả tối đa đọc mỗi lần nộp (theo lớp) |
