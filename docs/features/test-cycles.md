# Lịch thi và thu học phí / Exams and fees (test-cycles)

## Mục đích

Theo từng khóa của mỗi lớp, Vinh giữ lịch thi giữa kỳ, cuối kỳ cùng giáo viên, nhắc làm đề, và nhắc nhóm vận hành thu học phí đợt
tiếp theo. Giáo viên hay dời lịch thi, nên số buổi trong cài đặt chỉ là dự đoán ban đầu: kế hoạch trong file lớp ghi ngày nào, hoặc
giáo viên nói buổi nào, thì mọi lời nhắc theo đúng ngày đó.

For each class's course Vinh keeps the dates of the midterm and the final with the teachers, reminds them about the paper, and reminds
the operations group of the next fees. Teachers move exams, so the session numbers in the settings are only a first guess: the date in
the class's plan, or the session a teacher names, decides every reminder.

## Ai dùng

- Giáo viên của lớp: được hỏi và nhắc trong nhóm giáo viên, có gắn thẻ giáo viên chính.
- Ban quản lý: được nhắc thu học phí trong nhóm vận hành. Học phí không bao giờ được nhắc ở nhóm giáo viên, nhóm chính hay nhóm riêng.
- Học sinh, gia đình: không nhận gì.

## Khi nào chạy

Mọi việc lúc 08:00 (`askAt`). Máy tắt sáng đó thì Vinh làm bù trong hai ngày sau, ban ngày; lâu hơn thì bỏ qua và tin buổi sáng nêu tên.

1. **Thứ 2 của tuần trước tuần thi:** hỏi tuần sau thi luôn hay dời. Kế hoạch đã ghi ngày, hoặc giáo viên đã hẹn, thì hỏi lại cho chắc.
2. **Giáo viên trả lời ngay trong nhóm, không cần gắn thẻ Vinh:**
   - "thi luôn", "giữ lịch này": chốt ngày đó.
   - "buổi 14", "dời sang tuần sau nữa", "ngày 5/1", "lùi 1 tuần": dời, và hỏi lại một tuần trước ngày mới.
   - "chưa biết": thứ 2 tuần sau hỏi lại.
   - "dời em ạ", hoặc "dời sang tuần sau" khi lịch đang là tuần sau: Vinh hỏi buổi nào, không đoán.
   - Câu quá ngắn ("buổi 14", "xong rồi") chỉ tính khi trả lời đúng tin Vinh vừa nhắn hoặc trích dẫn tin đó. "Ok" chỉ tính khi Vinh hỏi
     "giữ lịch này đúng không ạ?".
   - Không ai trả lời: theo thang nhắc chung của giáo viên (1 giờ, 8 giờ, rồi báo nhóm vận hành), xem [teacher-watch](teacher-watch.md).
3. **Thứ 2 của tuần thi:** nhắc chuẩn bị đề. Bài thi ở buổi cuối khóa, hoặc rơi vào thứ 2, thì nhắc sớm hơn một tuần, gộp vào câu hỏi ở
   mục 1. Giáo viên đã thấy tin thì thôi nhắc lại trong ngày.
4. **Một tuần sau lần nhắc đó, hoặc một ngày trước ngày thi nếu sớm hơn:** hỏi đề xong chưa, đến khi giáo viên báo "đề xong rồi". Thi vào
   thứ 3 thì hai lần này trùng một sáng, chỉ có một tin hỏi đề xong chưa.
5. **Từ buổi áp chót của khóa (23 của 24):** nhắc nhóm vận hành thu học phí đợt tiếp theo, 5 ngày một lần, các lớp đến hạn cùng ngày gộp một
   tin, cho đến khi ban quản lý nhắn "B1.9 đã thu xong".

Khóa mới thì mọi mốc tính lại từ đầu. Một tuần sau bài thi cuối, các bài kiểm tra của khóa được ghi lại một lần cho báo cáo tháng, không
gửi tin nào.

## Theo quy định nào

BS-1 (§12 các mốc theo số buổi; §14 thi đúng buổi cuối thì nhắc sớm một tuần), Điều 8.2, Quy trình giáo viên 6, Điều 18.

## Lệnh

| Câu gõ (tiếng Việt / English) | Ai | Ghi chú |
|---|---|---|
| "B1.9 khi nào thi giữa kỳ" / "when is the midterm for B1.9" (`tests.status`) | nhân viên, lớp mình | chỉ xem |
| "lớp nào chưa nhập điểm thi" / "which classes have not entered test scores" (`tests.status`) | nhân viên, lớp mình | chỉ xem |
| "B1.9 thi giữa kỳ buổi 14", "B1.9 thi cuối kỳ ngày 5/1" / "the B1.9 midterm is in session 14" (`exam.schedule`) | nhân viên, lớp mình | nói lại lúc nào cũng được, lời sau cùng được tính |
| "B1.9 đã thu xong" / "the fees of B1.9 are in" (`fees.collected`) | ban quản lý | nói hai lần cũng không sao |

## Tin nhắn mẫu

Nhóm giáo viên (`exam-ask`, `exam-prepare`, `exam-ready`):

> Cô Lan ơi, tuần sau lớp B1.9 tới buổi 12 rồi, mình thi giữa kỳ luôn hay dời ạ?
>
> Cô Lan ơi, lịch đang là tuần sau lớp B1.9 thi giữa kỳ (thứ 3 ngày 12/01), mình giữ lịch này đúng không ạ?
>
> Cô Lan ơi, lớp B1.9 thi giữa kỳ thứ 6 ngày 25/12 rồi, cô chuẩn bị đề giúp em nhé.
>
> Cô Lan ơi, ngày mai (25/12) lớp B1.9 thi giữa kỳ, đề thi cô làm xong chưa ạ?

Nhóm vận hành (`fees`):

> Cô Hà ơi, lớp B1.9 (tới buổi 23/24 rồi), cô thu học phí đợt tiếp theo giúp em nhé.
> Thu xong cô nhắn "B1.9 đã thu xong" để em thôi nhắc ạ.

## Duyệt

Không có: chỉ viết cho nhóm giáo viên và nhóm vận hành.

## Chế độ

Bắt đầu ở "nháp" (shadow): mọi tin là bản nháp, câu trả lời của giáo viên chưa được ghi. Ở "tự động" (auto): như trên.

## Có thể sai ở đâu

- Lớp chưa có lịch học hoặc số buổi sai: ngày dự đoán sai theo. Kế hoạch trong file hoặc một câu của giáo viên sửa được ngay.
- Lớp chưa có nhóm giáo viên đã xác nhận: Vinh nhắn riêng giáo viên chính; không có cả hai thì báo nhóm vận hành mỗi ngày một lần.
- Giáo viên viết câu Vinh không hiểu mà không gắn thẻ: coi như đã thấy tin, 8 giờ sau nhắc lại. Gắn thẻ hoặc trích dẫn thì Vinh trả lời.

## Tắt

Đặt chế độ của "test-cycles" về "tắt" ở mục Tính năng của Bảng điều khiển.

## Cài đặt

Phạm vi `test-cycles`, ghi đè được theo lớp. Số buổi của khóa là của từng lớp ("khóa 20 buổi"), các mốc để 0 thì theo số đó.

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `midtermAt` | 0 | buổi thi giữa kỳ khi chưa ai nói; 0 = giữa khóa (12 của 24, 10 của 20) |
| `finalAt` | 0 | buổi thi cuối kỳ khi chưa ai nói; 0 = buổi cuối |
| `askAt` | 08:00 | giờ hỏi và nhắc |
| `feesAt` | 0 | nhắc thu học phí từ buổi này; 0 = buổi áp chót (23 của 24) |
| `feesEveryDays` | 5 | số ngày giữa hai lần nhắc |
