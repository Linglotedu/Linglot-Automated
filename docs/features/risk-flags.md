# Theo dõi học viên cần chú ý / Students to watch (risk-flags)

## Mục đích

Vinh phát hiện sớm học viên cần chú ý từ những gì đã ghi lại (báo cáo buổi học, bài nộp, điểm, bài chấm) và báo nhóm vận hành,
để không đến cuối khóa mới biết (Điều 3.2, 12.2). Mỗi lần báo là một sự việc có ngày và điều quy chế, không bao giờ là lời nhận
xét như "kém", "lười". Gia đình không bao giờ thấy cờ theo dõi.

Vinh spots students who need attention from what is recorded and tells the operations group. Each flag is a dated fact, never a
label; families never see one.

## Ai dùng

- Ban quản lý, nhóm vận hành: nhận một dòng mỗi khi có học viên mới cần chú ý.
- Nhóm giáo viên của lớp: chỉ nhận câu hỏi khi bài về nhà có vẻ không tự làm.
- Giáo viên, trợ giảng (lớp mình), chuyên môn: hỏi danh sách và tình hình, báo đã nhắc, bỏ theo dõi.

## Khi nào chạy

- Khi có báo cáo buổi học: đếm buổi vắng (nghỉ 2 buổi liền là việc của [make-up](make-up.md)).
- Khi tuần khóa (chủ nhật 20:00), khi có điểm của tuần đã khóa hoặc bài Workbook đã chấm: xét các cờ dưới. Cờ đủ 3 tuần liền ổn thì
  tự đóng.

## Theo quy định nào

BS-1 (§12), Điều 3.2, 7.1, 11.5, 12.2.

| Cờ | Khi nào | Điều |
|---|---|---|
| `absent` | vắng từ 3 trong 4 buổi gần nhất (buổi gia đình đã báo vẫn tính, có ghi rõ) | 12.2 |
| `missing-work` | 2 tuần đã khóa thiếu bài (tuần tạm dừng, xin phép, gia hạn không tính) | 7.1, 12.2 |
| `falling` | Workbook đi xuống 3 tuần liền, tổng từ 1 điểm; hoặc K12 xuống từ 1 mức | 7.1, 12.2 |
| `no-homework` | một tuần đã khóa không nộp bài nào | 11.5 |
| `check-own-work` | bài về nhà cao hơn kết quả trên lớp từ 2 mức, hoặc câu trả lời giống hệt bạn khác, kể cả câu sai | 3.2, 11.5 |

Tên vắng chỉ được tính khi chắc là bạn nào.

## Lệnh

Hỏi bằng lời thường; Vinh hiểu theo ý.

| Ví dụ (Việt / English) | Ai |
|---|---|
| "lớp chị có bạn nào đáng lo không" / "flagged students in B2.2" (`flags.list`, chỉ xem) | GV, TA (lớp mình), chuyên môn, BQL |
| "Minh dạo này thế nào" / "how is Minh doing" (`student.open` của `class-insight`) | như trên |
| "đã nhắc Minh rồi" (`flag.reminded`), "bỏ theo dõi Minh" (`flag.close`) | như trên; Vinh ghi ngay và nói lại |

Hỏi trong nhóm có gia đình: trả lời qua tin riêng; gia đình hỏi thì Vinh im.

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/risk-flags/` (`flag-bql`, `check-own-work`, `flag-escalated`, `flag-closed`). Ví dụ `flag-bql`:

> Lớp B2.2, bạn Đỗ Đức Minh vắng nhiều buổi gần đây (vắng 3/4 buổi gần nhất; …). Em báo để mọi người để ý bạn ạ.

`check-own-work` chỉ vào nhóm giáo viên và nói rõ Vinh chưa kết luận gì, không nói với bạn hay gia đình.

## Duyệt

Không cần.

## Chế độ

Bắt đầu ở "nháp": cờ được ghi nhưng đánh dấu nháp, không tính vào số liệu; tin là bản nháp. "Tự động": báo ngay.

## Có thể sai ở đâu

- Lớp chưa có nhóm giáo viên: câu hỏi "tự làm không" không gửi được, nhóm vận hành được báo một lần.
- Chưa chọn nhóm vận hành: cờ vẫn được ghi, Bảng điều khiển cảnh báo.
- Tên vắng trùng hai bạn: không tính buổi đó.

## Tắt

Đặt chế độ của "risk-flags" về "tắt" ở mục Tính năng. Cờ đã có vẫn còn.

## Cài đặt

Phạm vi `risk-flags`, ghi đè được theo lớp:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `window` | 4 | số tuần đã khóa được xét |
| `absent.lastSessions` / `min` / `countExcused` | 4 / 3 / true | ngưỡng vắng |
| `missingWork.min` / `excuseNotices` | 2 / true | ngưỡng thiếu bài |
| `falling.weeks` / `minDrop` / `minLevels` | 3 / 1 / 1 | ngưỡng đi xuống |
| `checkOwnWork.gapSteps` / `sameMinItems` / `sameMinWrong` | 2 / 8 / 2 | ngưỡng "tự làm không" |
| `autoCloseWeeks` | 3 | số tuần ổn thì tự bỏ theo dõi |
