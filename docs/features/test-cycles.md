# Lịch thi và thu học phí / Exams and fees (test-cycles)

## Mục đích

Theo từng khóa của mỗi lớp, Vinh giữ lịch thi giữa kỳ, cuối kỳ cùng giáo viên, nhắc làm đề, và nhắc nhóm vận hành thu học phí đợt
tiếp theo. Số buổi trong cài đặt chỉ là dự đoán ban đầu: ngày ghi trong kế hoạch của file lớp, hoặc buổi giáo viên nói, quyết định
mọi lời nhắc.

For each class's course Vinh keeps the midterm and final dates with the teachers, reminds them about the paper, and reminds the
operations group of the next fees. The class plan or the teacher's word decides the date.

## Ai dùng

- Giáo viên của lớp: được hỏi và nhắc trong nhóm giáo viên.
- Ban quản lý: được nhắc thu học phí trong nhóm vận hành (không bao giờ ở nhóm giáo viên hay nhóm gia đình).

## Khi nào chạy

Mọi việc lúc 08:00 (`askAt`); máy tắt thì làm bù trong hai ngày sau.

1. **Thứ 2 của tuần trước tuần thi:** hỏi tuần sau thi luôn hay dời (đã có ngày thì hỏi lại cho chắc).
2. **Giáo viên trả lời ngay trong nhóm, không cần gắn thẻ:** giữ lịch, dời sang buổi hay ngày khác (hỏi lại một tuần trước ngày
   mới), hoặc chưa biết (thứ 2 tuần sau hỏi lại). Nói "dời" mà không nói sang đâu thì Vinh hỏi buổi nào, không đoán. Câu quá ngắn
   chỉ được tính khi trả lời đúng tin Vinh. Không ai trả lời thì theo thang nhắc của [teacher-watch](teacher-watch.md).
3. **Thứ 2 của tuần thi:** nhắc chuẩn bị đề (thi buổi cuối khóa hay thứ 2 thì sớm hơn một tuần).
4. **Một tuần sau, hoặc một ngày trước ngày thi nếu sớm hơn:** hỏi đề xong chưa, đến khi giáo viên báo xong.
5. **Từ buổi áp chót của khóa (23 của 24):** nhắc nhóm vận hành thu học phí, 5 ngày một lần, các lớp cùng ngày gộp một tin, đến
   khi ban quản lý báo đã thu xong.

Khóa mới thì mọi mốc tính lại. Một tuần sau bài thi cuối, các bài kiểm tra của khóa được ghi cho báo cáo tháng.

## Theo quy định nào

BS-1 (§12 mốc theo số buổi; §14 thi buổi cuối thì nhắc sớm một tuần), Điều 8.2, 18, Quy trình giáo viên 6.

## Lệnh

| Ví dụ (Việt / English) | Ai |
|---|---|
| "B1.9 khi nào thi giữa kỳ", "lớp nào chưa nhập điểm thi" / "when is the midterm for B1.9" (`tests.status`, chỉ xem) | nhân viên, lớp mình |
| "B1.9 thi giữa kỳ buổi 14", "B1.9 thi cuối kỳ ngày 5/1" (`exam.schedule`); lời sau cùng được tính | nhân viên, lớp mình |
| "B1.9 đã thu xong" / "the fees of B1.9 are in" (`fees.collected`) | ban quản lý |

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/test-cycles/` (`exam-ask`, `exam-prepare`, `exam-ready` vào nhóm giáo viên; `fees` vào nhóm vận
hành). Ví dụ:

> Cô Lan ơi, tuần sau lớp B1.9 tới buổi 12 rồi, mình thi giữa kỳ luôn hay dời ạ?

## Duyệt

Không có.

## Chế độ

Bắt đầu ở "nháp": tin là bản nháp, câu trả lời của giáo viên chưa được ghi. "Tự động": như trên.

## Có thể sai ở đâu

- Lớp chưa có lịch học hoặc số buổi sai: ngày dự đoán sai theo; kế hoạch trong file hoặc một câu của giáo viên sửa ngay.
- Lớp chưa có nhóm giáo viên: nhắn riêng giáo viên chính; không có cả hai thì báo nhóm vận hành mỗi ngày một lần.
- Câu trả lời Vinh không hiểu mà không gắn thẻ: coi như đã thấy tin, 8 giờ sau nhắc lại.

## Tắt

Đặt chế độ của "test-cycles" về "tắt" ở mục Tính năng.

## Cài đặt

Phạm vi `test-cycles`, ghi đè được theo lớp. Số buổi của khóa là của từng lớp ("khóa 20 buổi"); mốc để 0 thì theo số đó.

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `midtermAt` | 0 | buổi thi giữa kỳ; 0 = giữa khóa |
| `finalAt` | 0 | buổi thi cuối kỳ; 0 = buổi cuối |
| `askAt` | 08:00 | giờ hỏi và nhắc |
| `feesAt` / `feesEveryDays` | 0 / 5 | nhắc học phí từ buổi này (0 = áp chót), mấy ngày một lần |
