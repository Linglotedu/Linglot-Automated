# Trả lời gia đình / Answers to families (family-qa)

**Chỉ chạy ở lớp được bật** ("lớp B2.2 phụ huynh hỏi thì em trả lời nhé", hoặc cài đặt `qa.answers`). Mặc định thầy cô trả lời gia đình, Vinh chỉ gửi và thả like ([cách cư xử](../conduct.md)).

Trả lời phụ huynh, học viên từ dữ liệu, chỉ trong nhóm riêng (hoặc 1-1) của nhà đó: bài đã nộp, còn thiếu, lịch học, kế hoạch tuần,
cách nộp bài, file sách, điểm đã trả hoặc đã công bố. Không trả lời trong nhóm chính.

Quy định: BS-2; Điều 9.3, 10.2, 12.4, 14.

## Khi nào chạy

- Gọi Vinh: trả lời ngay. Không gọi: sau `qa.pgAnswerAfterMinutes` (5) phút, nếu thầy cô chưa trả lời; nhiều tin liền nhau được một câu.
- Nhóm riêng bật sẵn; ban quản lý nói "ngừng nhắn nhà …" thì thôi ([group-registry](group-registry.md)).

## Lệnh

Không có lệnh gõ.

- "Con em tuần này còn thiếu bài gì ạ?" (what is still missing)
- "Tối nay con có học không?" (is there a lesson tonight)
- "Cho em xin file sách" (can I have the book files)

## Lưu ý

- Con luôn lấy từ nhóm, không từ câu hỏi; không nói về bạn khác.
- Vinh đọc sẵn hồ sơ của bạn: lịch, link phòng hôm nay nếu có, bài tập, đã nộp, điểm, vắng.
- Điểm bảng tuần chỉ nói sau khi bảng đã lên nhóm chính.
- Không cho đáp án, không nói học phí, không tự hứa gia hạn hay đổi lịch.
- Câu trả lời không khớp dữ liệu thì viết lại, bỏ câu không có căn cứ; không còn gì thì im lặng và báo người trả lời. AI tắt, hết ngân sách cũng vậy.
- File sách: gửi nguyên văn hướng dẫn ban quản lý soạn; chưa soạn thì chuyển nguyên văn câu hỏi cho thầy cô của lớp.
- Nhân viên hỏi thì nêu lớp và tên ([class-insight](class-insight.md)).

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `howto.A2`, `.B1`, `.B2`, `.C1`, `.IELTS` | trống | Hướng dẫn nộp bài, file sách theo trình độ (tối đa 1500 ký tự) |
