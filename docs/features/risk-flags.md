# Theo dõi học viên cần chú ý / Students to watch (risk-flags)

## Mục đích

Vinh tự phát hiện sớm học viên cần chú ý từ những gì đã được ghi lại (báo cáo buổi học, bài nộp, điểm, bài chấm) và
báo ngay giáo viên của lớp và ban quản lý, để không đến cuối khóa mới biết (Điều 3.2, 12.2). Mỗi lần báo là một sự việc
có ngày và điều quy chế, không bao giờ là lời nhận xét như “kém”, “lười”. Gia đình không bao giờ thấy cờ theo dõi.

Vinh spots students who need attention early, from what is already recorded (lesson reports, work handed in, marks,
gradings), and tells the class's teacher and the management at once. Each flag is a dated fact with its article, never
a label. Families never see a flag.

## Ai dùng

- Giáo viên (GV) và trợ giảng (TA) của lớp: nhận tin riêng khi có học viên mới cần chú ý; hỏi danh sách, hỏi tình hình
  một học viên, báo đã nhắc, bỏ theo dõi (chỉ lớp của mình).
- Chuyên môn và ban quản lý (BQL): nhận một dòng trong nhóm điều hành; xem mọi lớp.
- Học viên: chỉ nhận một tin nhắc nhẹ trong nhóm riêng khi cả tuần không nộp bài (không nhắc đến theo dõi).

## Khi nào chạy

- Khi có báo cáo buổi học: đếm buổi vắng của từng học viên trong 4 buổi gần nhất.
- Khi tuần khóa (Chủ nhật 21:00): thiếu bài, điểm đi xuống, cả tuần không nộp bài, bài cần xem có tự làm không; cờ
  đủ 3 tuần liền ổn thì tự đóng.
- Khi có điểm của một tuần đã khóa, hoặc bài Workbook đã chấm vào nhóm giáo viên: xét lại học viên đó.
- Tối thứ 2, 18:00 đến 21:30: tin nhắc nhẹ sau tuần không nộp bài (bỏ qua nếu máy tắt cả khung giờ, không gửi muộn).

## Theo quy định nào

Điều 3.2, Điều 7.1, Điều 11.5, Điều 12.2 (`source` trong mã); ngưỡng ở `risk-flags` trong
packs/linglot/config/defaults.yaml, mỗi giá trị có `_source`.

| Cờ / Flag | Khi nào / When | Điều |
|---|---|---|
| `absent` | vắng từ 2 trong 4 buổi gần nhất; buổi gia đình đã báo vẫn tính nhưng ghi rõ / absent from 2 of the last 4 sessions | 12.2 |
| `missing-work` | 2 tuần đã khóa thiếu bài; tuần tạm dừng hoặc gia đình đã xin phép, xin gia hạn không tính / two closed weeks with work missing | 7.1, 12.2 |
| `falling` | Workbook đi xuống 3 tuần liền, tổng cộng từ 1 điểm; hoặc K12 xuống tổng cộng từ 1 mức / three weeks going down | 7.1, 12.2 |
| `no-homework` | một tuần đã khóa không nộp bài nào / nothing handed in for a week | 11.5 |
| `check-own-work` | bài về nhà cao hơn kết quả trên lớp (sao, bài kiểm tra) từ 2 mức; hoặc câu trả lời giống hệt bài bạn khác, kể cả câu sai / homework far above class work, or the same answers as another student | 3.2, 11.5 |

Tên trong danh sách vắng của báo cáo chỉ được tính khi chắc chắn là bạn nào (họ tên đủ, hoặc tên chỉ một bạn có); tên
hai bạn trùng thì không tính.

## Lệnh

| Câu gõ (tiếng Việt / English) | Ai | Ở đâu |
|---|---|---|
| “lớp chị có bạn nào đáng lo không”, “bạn nào đuối nhất khối B2”, “học viên đang theo dõi lớp B2.2” / “any students I should worry about”, “flagged students in B2.2” (`flags.list`, chỉ xem, đoán khi gõ sai) | GV, TA (lớp mình), chuyên môn, BQL | tin riêng, nhóm điều hành, nhóm giáo viên; hỏi trong nhóm của gia đình thì BQL nhận trả lời qua tin riêng, gia đình hỏi thì Vinh im |
| “Minh dạo này thế nào” / “how is Minh doing” (`student.overview`, chỉ xem) | như trên | như trên |
| “đã nhắc Minh rồi”, “chị nhắc Minh rồi” / “I reminded Minh” (`flag.reminded`) | GV, TA (lớp mình), chuyên môn, BQL | Vinh đọc lại, chờ “đúng” |
| “Minh ổn rồi, bỏ theo dõi”, “bỏ theo dõi Minh” / “stop watching Minh” (`flag.close`) | như trên | Vinh đọc lại, chờ “đúng” |

## Tin nhắn mẫu

Gửi giáo viên của lớp (tin riêng, `language.staff`), `flag-gv`:

> Vinh báo anh/chị: lớp B2.2, bạn Đỗ Đức Minh: vắng nhiều buổi gần đây (Điều 12.2).
> - vắng 2/4 buổi gần nhất
> - vắng buổi 6 (08/12)
> - vắng buổi 8 (22/12) (gia đình đã báo)
> Anh/chị xem giúp Vinh nhé. Nhắc bạn rồi thì anh/chị nhắn “đã nhắc Minh rồi”; bạn ổn rồi thì nhắn “Minh ổn rồi, bỏ theo dõi”.
>
> For your attention: B2.2, Đỗ Đức Minh: missed several recent sessions (Điều 12.2). … Once you have reminded them, say “I reminded Minh”; once they are fine, say “stop watching Minh”.

Nhóm điều hành (`language.control`), `flag-bql`: “Theo dõi học viên: lớp B2.2, Đỗ Đức Minh: vắng nhiều buổi gần đây
(Điều 12.2): vắng 2/4 buổi gần nhất; …” / “Student to watch: B2.2, Đỗ Đức Minh: missed several recent sessions …”.

Câu hỏi riêng cho giáo viên, `check-own-work` (không gửi nhóm điều hành, không gửi gia đình): “Anh/chị xem giúp Vinh
bài của Trần Thu Hà (lớp B2.2) tuần này có tự làm không ạ? Vinh thấy: … Vinh chỉ hỏi để anh/chị xem, không kết luận gì
và không báo gia đình.” / “Could you check whether Trần Thu Hà (B2.2) did this week's work on their own? …”.

Tuần sau vẫn không nộp (giáo viên và nhóm điều hành), `flag-escalated`: “Theo dõi học viên (Điều 11.5): lớp B1.7, Ngô
Thảo tuần 21/12 vẫn không nộp bài nào, dù tuần trước cũng không nộp và đã được nhắc. …”.

Tự bỏ theo dõi (tin riêng giáo viên), `flag-closed`: “Vinh bỏ theo dõi Đỗ Đức Minh (lớp B2.2): thiếu bài nhiều tuần.
Lý do: 3 tuần liền nộp đủ bài và đi học đều. …”.

Nhóm riêng của học viên (`language.family`), `homework-reminder`: “Thảo ơi, tuần vừa rồi Vinh chưa nhận được bài tập
về nhà của em. Em làm bài tuần này rồi chụp gửi vào nhóm này nhé, có gì chưa rõ thì cứ hỏi Vinh nha.” Không nhắc đến
theo dõi, quy chế hay AI.

## Duyệt

Báo đã nhắc và bỏ theo dõi: Vinh đọc lại (ai, cờ nào) và chờ người nói “đúng” / “ok”. Báo cờ cho giáo viên và ban quản lý
không cần duyệt (chỉ gửi nội bộ). Tin nhắc nhẹ cho học viên không cần duyệt, theo giờ im lặng của gia đình.

## Chế độ

Bắt đầu ở “nháp” (shadow): cờ vẫn được ghi nhưng đánh dấu nháp, không tính vào số liệu hay báo cáo; mọi tin chỉ là bản
nháp. Ở “tự động” (auto): báo ngay như trên. Danh sách và tình hình học viên ở chế độ nháp chỉ hiện cờ nháp, có ghi chú.

## Có thể sai ở đâu

- Lớp chưa có giáo viên: chỉ nhóm điều hành nhận dòng báo (có ghi chú); câu hỏi “tự làm không” thì giữ lại và ghi log.
- Nhóm điều hành chưa được chọn: chỉ giáo viên nhận tin.
- Học viên chưa có nhóm riêng đã xác nhận: không gửi tin nhắc nhẹ (ghi “failed” trong sổ bước), cờ vẫn báo giáo viên.
- Tên vắng ghi không rõ (hai bạn trùng tên): không tính buổi vắng đó.
- Máy tắt cả khung giờ nhắc tối thứ 2: tin nhắc bị bỏ qua và tin buổi sáng nêu tên; không gửi muộn.
- Một cờ đã đóng thì những sự việc trước lúc đóng không làm cờ mới.

## Tắt

Đặt chế độ của “risk-flags” về “tắt” ở mục Tính năng của Bảng điều khiển. Cờ đã có vẫn còn, không cờ mới, không tin nhắc.

## Cài đặt

Phạm vi `risk-flags` (ghi đè được theo lớp):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `window` | 4 | số tuần đã khóa được xét |
| `absent.lastSessions` / `absent.min` / `absent.countExcused` | 4 / 2 / true | xét 4 buổi gần nhất, vắng từ 2 buổi thì báo, buổi gia đình đã báo vẫn tính |
| `missingWork.min` / `missingWork.excuseNotices` | 2 / true | thiếu bài từ 2 tuần; tuần gia đình xin phép, xin gia hạn không tính |
| `falling.weeks` / `falling.minDrop` / `falling.minLevels` | 3 / 1 / 1 | 3 tuần liền đi xuống, tổng cộng từ 1 điểm Workbook hoặc 1 mức K12 |
| `noHomework.remindAt` / `noHomework.remindUntil` | 18:00 / 21:30 | khung giờ tối thứ 2 gửi tin nhắc nhẹ |
| `checkOwnWork.gapSteps` / `sameMinItems` / `sameMinWrong` | 2 / 8 / 2 | chênh từ 2 mức (trên 4 mức); giống nhau từ 8 câu và chung ít nhất 2 câu sai |
| `autoCloseWeeks` | 3 | đủ 3 tuần liền ổn thì tự bỏ theo dõi |
