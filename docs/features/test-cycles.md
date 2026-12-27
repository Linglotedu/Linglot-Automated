# Thi giữa kỳ, cuối kỳ và học phí / Test cycles (test-cycles)

Vinh hỏi giáo viên lịch thi, nhắc chuẩn bị đề, và nhắc ban quản lý thu học phí đợt tiếp theo.

Quy định: BS-1 §12, §14; Điều 8.2, 18; Quy trình giáo viên 6.

## Khi nào chạy

Mọi tin gửi từ 08:00 đến 20:00; việc lỡ vì máy tắt được làm bù trong 2 ngày.

- Thứ 2 tuần trước tuần thi: hỏi giáo viên thi đúng lịch hay lùi. Trả lời "chưa biết" thì thứ 2 sau hỏi lại.
- Thứ 2 tuần thi: nhắc chuẩn bị đề (sớm một tuần nếu thi vào thứ 2 hoặc buổi cuối khóa).
- Một tuần sau, hoặc một ngày trước khi thi nếu sớm hơn: hỏi đề xong chưa.
- Từ buổi kế cuối, hoặc buổi được dặn: nhắc thu học phí trong nhóm vận hành, hoặc riêng một người của ban quản lý; 5 ngày một lần đến khi báo đã thu xong.

Buổi thi mặc định là buổi giữa và buổi cuối khóa; kế hoạch trong file lớp hoặc lời giáo viên được ưu tiên.

## Lệnh

- "B1.9 thi giữa kỳ buổi 14" (the midterm is in session 14), "đề thi cuối kỳ B1.9 xong rồi": giáo viên; ghi ngay, không đọc lại.
- "B2.2 khi nào thi giữa kỳ", "lớp nào chưa nhập điểm thi" (which classes lack test scores).
- "B1.9 đã thu xong" (fees are in); "B1.9 đến buổi 24 nhắc cô thu tiền", "thu tiền chỉ nhắn cho cô" (from lesson 24; tell only me): chỉ ban quản lý.

## Lưu ý

- Trong nhóm giáo viên, trả lời không cần tag; câu ngắn chỉ tính khi đang trả lời câu Vinh hỏi. Không rõ ngày thì hỏi lại, không đoán.
- Giáo viên đã xem tin nhắc chuẩn bị đề thì không hỏi lại việc đó trong ngày.
- Học phí chỉ nhắc nội bộ, không nhắn gia đình hay giáo viên.
- Ở "nháp": tin là bản nháp; điều nhân viên nói qua lệnh vẫn được ghi.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `midtermAt` | 0 (giữa khóa) | Buổi thi giữa kỳ |
| `finalAt` | 0 (buổi cuối) | Buổi thi cuối kỳ |
| `askAt` | 08:00 | Giờ gửi |
| `feesAt` | 0 (buổi kế cuối) | Bắt đầu nhắc học phí |
| `feesTo` | trống (nhóm vận hành) | Nhắc riêng ai trong ban quản lý |
| `feesEveryDays` | 5 | Nhắc lại sau mấy ngày |
