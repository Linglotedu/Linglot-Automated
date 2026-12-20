# Theo dõi học viên cần chú ý / Students to watch (risk-flags)

## Mục đích

Vinh tự phát hiện sớm học viên cần chú ý từ những gì đã được ghi lại (báo cáo buổi học, bài nộp, điểm, bài chấm) và
báo ngay nhóm vận hành, để không đến cuối khóa mới biết (Điều 3.2, 12.2). Mỗi lần báo là một sự việc
có ngày và điều quy chế, không bao giờ là lời nhận xét như “kém”, “lười”. Gia đình không bao giờ thấy cờ theo dõi.

Vinh spots students who need attention early, from what is already recorded (lesson reports, work handed in, marks,
gradings), and tells the operations group at once. Each flag is a dated fact with its article, never
a label. Families never see a flag.

## Ai dùng

- Ban quản lý, trong nhóm vận hành: nhận một dòng mỗi khi có học viên mới cần chú ý; xem mọi lớp.
- Nhóm giáo viên của lớp: chỉ nhận câu hỏi khi bài về nhà có vẻ không tự làm (có gắn thẻ giáo viên chính).
- Giáo viên, trợ giảng, chuyên môn: hỏi danh sách, hỏi tình hình một học viên, báo đã nhắc, bỏ theo dõi (giáo viên và trợ giảng: lớp mình).
- Học viên, gia đình: không nhận gì.

## Khi nào chạy

- Khi có báo cáo buổi học: đếm buổi vắng của từng học viên trong 4 buổi gần nhất. (Nghỉ 2 buổi liền là việc của [make-up](make-up.md).)
- Khi tuần khóa (Chủ nhật 20:00): thiếu bài, điểm đi xuống, cả tuần không nộp bài, bài cần xem có tự làm không; cờ đủ 3 tuần liền ổn
  thì tự đóng.
- Khi có điểm của một tuần đã khóa, hoặc bài Workbook đã chấm vào nhóm giáo viên: xét lại học viên đó.

## Theo quy định nào

BS-1 (§12), Điều 3.2, Điều 7.1, Điều 11.5, Điều 12.2 (`source` trong mã); ngưỡng ở `risk-flags` trong
packs/linglot/config/defaults.yaml, mỗi giá trị có `_source`.

| Cờ / Flag | Khi nào / When | Điều |
|---|---|---|
| `absent` | vắng từ 3 trong 4 buổi gần nhất; buổi gia đình đã báo vẫn tính nhưng ghi rõ / absent from 3 of the last 4 sessions | 12.2 |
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

Nhóm vận hành, `flag-bql`:

> Lớp B2.2, bạn Đỗ Đức Minh vắng nhiều buổi gần đây (vắng 3/4 buổi gần nhất; vắng buổi 5 (01/12); vắng buổi 7 (15/12); vắng buổi 8 (22/12)).
> Em báo để mọi người để ý bạn ạ.

Nhóm giáo viên, `check-own-work` (không gửi nhóm vận hành, học viên hay gia đình):

> Cô Lan ơi, em thấy bài tuần này của bạn Trần Thu Hà (lớp B2.2) hơi khác mọi khi ạ: bài về nhà Workbook 9.5/10 (14/12); trên lớp Bài kiểm
> tra 5/10. Cô xem giúp bạn có tự làm không nhé. Em chỉ nêu điều em thấy thôi, chưa kết luận gì và không nói với bạn hay gia đình ạ.

Nhóm vận hành, tuần sau vẫn không nộp (`flag-escalated`): "Lớp B1.7, bạn Ngô Thảo tuần 21/12 vẫn không nộp bài nào, tuần trước đó cũng vậy.
Mọi người xem có cần gọi cho gia đình không ạ." Tự bỏ theo dõi (`flag-closed`): "Bạn Đỗ Đức Minh (lớp B2.2) ổn rồi nên em thôi theo dõi ạ. …".

## Duyệt

Báo đã nhắc và bỏ theo dõi: Vinh đọc lại (ai, cờ nào) và chờ người nói "đúng" / "ok". Các tin nội bộ không cần duyệt.

## Chế độ

Bắt đầu ở “nháp” (shadow): cờ vẫn được ghi nhưng đánh dấu nháp, không tính vào số liệu hay báo cáo; mọi tin chỉ là bản
nháp. Ở “tự động” (auto): báo ngay như trên. Danh sách và tình hình học viên ở chế độ nháp chỉ hiện cờ nháp, có ghi chú.

## Có thể sai ở đâu

- Lớp chưa có nhóm giáo viên hay giáo viên chính: câu hỏi "tự làm không" không gửi được, nhóm vận hành được báo một lần.
- Nhóm vận hành chưa được chọn: cờ vẫn được ghi, bảng điều khiển hiện cảnh báo.
- Tên vắng ghi không rõ (hai bạn trùng tên): không tính buổi vắng đó.
- Một cờ đã đóng thì những sự việc trước lúc đóng không làm cờ mới.

## Tắt

Đặt chế độ của “risk-flags” về “tắt” ở mục Tính năng của Bảng điều khiển. Cờ đã có vẫn còn, không cờ mới.

## Cài đặt

Phạm vi `risk-flags` (ghi đè được theo lớp):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `window` | 4 | số tuần đã khóa được xét |
| `absent.lastSessions` / `absent.min` / `absent.countExcused` | 4 / 3 / true | xét 4 buổi gần nhất, vắng từ 3 buổi thì báo, buổi gia đình đã báo vẫn tính |
| `missingWork.min` / `missingWork.excuseNotices` | 2 / true | thiếu bài từ 2 tuần; tuần gia đình xin phép, xin gia hạn không tính |
| `falling.weeks` / `falling.minDrop` / `falling.minLevels` | 3 / 1 / 1 | 3 tuần liền đi xuống, tổng cộng từ 1 điểm Workbook hoặc 1 mức K12 |
| `checkOwnWork.gapSteps` / `sameMinItems` / `sameMinWrong` | 2 / 8 / 2 | chênh từ 2 mức (trên 4 mức); giống nhau từ 8 câu và chung ít nhất 2 câu sai |
| `autoCloseWeeks` | 3 | đủ 3 tuần liền ổn thì tự bỏ theo dõi |
