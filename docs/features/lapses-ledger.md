# Sổ việc chưa làm đúng quy chế / Lapses ledger (lapses-ledger)

## Mục đích

Các tính năng khác ghi lại những việc giáo viên, trợ giảng chưa làm đúng quy chế (Chương VI): báo cáo buổi học muộn, link
Zoom muộn, kế hoạch tuần muộn, thống kê muộn, duyệt bài chấm muộn, chưa chấm tay theo lượt, vắng họp (loại cuối, vắng họp, chỉ còn ở các ghi nhận cũ). Tính năng này
trả lời khi ban quản lý (BQL) hỏi “tháng này GV nào trễ báo cáo nhiều”, bằng một danh sách đánh số để BQL xác nhận hoặc bỏ. Sáng
thứ 2 Vinh gửi nhóm điều hành một tin ngắn đếm việc tuần trước của từng giáo viên; không có việc nào thì không gửi. Vinh chỉ ghi sự việc (ngày, điều quy chế, bằng chứng), không bao giờ tính số tiền và không gọi ai là
“lười”, “kém”.

The other features record what teachers and assistants did not do as the rules (Chương VI) require: lesson reports late, Zoom
link late, weekly plan late, stats late, graded work approved late, hand-graded turn missed, meeting missed. This feature
answers when the management (BQL) asks “which teacher was late with reports most this month”, with a numbered list to confirm or
dismiss. On Monday morning Vinh sends the control group one short message counting last week's items per teacher, and nothing when there were none. Vinh records what happened (date, article, evidence) and never an amount or a label.

## Ai dùng

Chỉ ban quản lý (BQL, quản trị). Giáo viên, trợ giảng và chuyên môn bị từ chối; trong nhóm gia đình thì không có gì lộ ra,
BQL được trả lời qua tin riêng. Danh sách chỉ gửi vào nhóm điều hành, không bao giờ vào nhóm giáo viên hay nhóm gia đình.

## Khi nào chạy

Thứ 2 lúc 08:30 (`weekly`, đến 12:00, không gửi muộn): một tin ngắn trong nhóm điều hành, mỗi giáo viên một dòng với số việc của tuần trước theo loại (link Zoom muộn, báo cáo muộn hoặc thiếu, chưa chấm bài…); việc đã bỏ và việc ở chế độ nháp không tính; tuần không có việc nào thì không gửi gì. Ngoài ra chỉ khi BQL hỏi hoặc trả lời, xem phần Lệnh. Việc đã làm thay (ví dụ gửi link Zoom cố định) được ghi rõ. Một danh sách tối đa
`maxItems` (30) việc; câu trả lời nói còn bao nhiêu việc nữa.

## Theo quy định nào

Chương VI: Điều 19 (lỗi của giáo viên), Điều 20 (lỗi của trợ giảng), Điều 21 (mức xử lý theo số lần tái phạm), Điều 22 (mức
trừ cố định cho từng lỗi). Vinh không tính mức xử lý hay tiền: BQL quyết định. Một tin nhắc của Vinh có tính là “nhắc nhở”
theo kỷ luật hay không là quyết định của BQL (câu hỏi Q-22, mặc định là không). Việc đã xác nhận được đưa vào báo cáo tháng.

Loại việc đọc từ chữ của quy định: `zoom-link-late`, `report-late`, `plan-late`, `stats-late`, `grading-late`,
`rotation-missed`, `meeting`, `other`.

## Lệnh

| Câu gõ (tiếng Việt / English) | Ai | Ghi chú |
|---|---|---|
| “tháng này GV nào trễ báo cáo nhiều”, “danh sách lỗi tháng 11”, “việc trễ link Zoom tuần này” / “who was late the most this month”, “lapses last month” (`lapses.list`, chỉ xem, đoán khi gõ sai) | BQL, quản trị | Kỳ: tuần này, tuần trước, tháng này, tháng trước, tháng N. Loại: báo cáo, link Zoom, kế hoạch, thống kê, chấm bài, họp. “nhiều nhất” xếp người theo số việc. Hỏi theo tên người cũng được. |
| “tổng kết việc trễ tuần trước”, “tóm tắt lỗi tuần 7/12”, “tổng kết việc trễ tuần này” / “lapse summary last week” (`lapses.week`, chỉ xem, đoán khi gõ sai) | BQL, quản trị | Tuần nào cũng hỏi được: để trống là tuần trước, hoặc một ngày trong tuần đó. Chỉ số việc của từng giáo viên; muốn từng việc thì hỏi “danh sách lỗi tuần trước” |
| “xác nhận 1, 3”, “xác nhận 1, 3; bỏ 2 vì mất điện”, “xác nhận cô Lan 22/12” / “confirm 1, 3; dismiss 2 because of a power cut” (`lapse.confirm`) | BQL, quản trị | Số theo danh sách gần nhất người đó đã hỏi. Vinh ghi ngay tất cả và nói lại |
| “bỏ 2 vì mất điện”, “bỏ cô Lan 22/12 vì ốm” / “dismiss 2 because of a power cut” (`lapse.dismiss`) | BQL, quản trị | Như trên; lý do được giữ cùng quyết định |

Số không có trong danh sách, người không rõ, một ngày có hai việc: Vinh không ghi gì và nói cần làm gì tiếp (hỏi danh sách rồi
trả lời theo số). Quyết định có thể đổi: nói lại bằng lệnh kia (“bỏ 2”, sau đó “xác nhận 2”); quyết định sau thay quyết định
trước, cả hai nằm trong nhật ký.

## Tin nhắn mẫu

Trả lời “tháng này GV nào trễ báo cáo nhiều”, `list`: “Việc chưa làm đúng quy chế (báo cáo muộn) trong tháng 12/2026, xếp theo số
việc: 3 việc (đã xác nhận 0, chờ 3, đã bỏ 0).
1. Cô Lan: 2 việc (báo cáo muộn 2); đã xác nhận 0, chờ 2, đã bỏ 0 …”.

Tin sáng thứ 2, `week`: “Tuần 14/12 đến 20/12, việc giáo viên chưa làm đúng quy chế: 3 việc.
- Cô Lan: báo cáo muộn 2, link Zoom muộn 1” / “Week 14/12 to 20/12, what teachers did not do as the rules require: 3 items.”.

## Duyệt

`lapse.confirm` và `lapse.dismiss` ghi ngay, rồi Vinh nói lại: “Em đã ghi: xác nhận 2 việc, bỏ 1 việc.” Đổi ý thì nói lại, quyết định sau thay quyết định trước. Câu trả lời “hỏi” chỉ đọc, không cần duyệt.

## Chế độ

Bắt đầu ở “tự động” (auto) vì chỉ viết cho ban quản lý (`managementOnly`). Ở “nháp” (shadow): số thứ tự không được lưu
 nên chưa xác nhận được, không ghi quyết định nào. Việc ghi nhận từ các tính năng khác ở chế độ nháp không bao giờ
được liệt kê.

## Có thể sai ở đâu

- Tên người lấy từ danh sách thành viên của nhóm điều hành; chưa đọc được thì danh sách ghi mã người đó. Sự việc vẫn đủ.
- Số trong lệnh luôn là của danh sách gần nhất người đó nhận khi hỏi: hỏi một danh sách
  khác thì số cũ không còn dùng được. Số không có thì Vinh không ghi gì.
- Việc đã ghi chế độ nháp không bao giờ xác nhận được (từ chối, nêu rõ).

## Tắt

Đặt chế độ của “lapses-ledger” về “tắt” ở mục Tính năng của Bảng điều khiển. Sự việc vẫn được các tính năng khác ghi; quyết định
đã lưu vẫn còn. Hỏi và xác nhận không còn.

## Cài đặt

Phạm vi `lapses-ledger`:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `weekly.weekday` / `weekly.at` / `weekly.until` | 1 / 08:30 / 12:00 | ngày và khung giờ tin ngắn tuần trước |
| `maxItems` | 30 | số việc nhiều nhất trong một danh sách |

## English summary

The other features record lapses as facts (Chương VI). On Monday at 08:30 (until 12:00, never late) the control group gets one short message: last week, each teacher's count by kind (dismissed and trial-mode facts left out), nothing when there were none; “lapse summary last week” (`lapses.week`) shows any week again. BQL (and admin) ask “which teacher was late with
reports most this month” and get a numbered list by person: the kind, the date, the article and the evidence, with steps Vinh covered
marked, at most 30. A GV, TA or chuyên môn is refused, a family place gets nothing and BQL is answered by direct message. “confirm 1, 3;
dismiss 2 because of a power cut” is resolved against the list they asked for last, read back once, and on “ok” makes one decision per
item with the reason; or by person and date (“confirm Lan 22/12”). A number not on the list, an unknown person or a day with two items
changes nothing and says what to do. Confirmed facts feed the monthly report; an amount is never computed. Starts in `auto` because it
answers only the management; in `shadow` no numbers are stored and no decision is recorded.
