# Sổ việc chưa làm đúng quy chế / Lapses ledger (lapses-ledger)

## Mục đích

Các tính năng khác ghi lại những việc giáo viên, trợ giảng chưa làm đúng quy chế (Chương VI): báo cáo buổi học muộn, link
Zoom muộn, kế hoạch tuần muộn, thống kê muộn, duyệt bài chấm muộn, chưa chấm tay theo lượt, vắng họp (hai loại cuối chỉ còn ở các ghi nhận cũ). Tính năng này gom
những việc đó mỗi tuần thành một danh sách đánh số cho ban quản lý (BQL) xác nhận hoặc bỏ, và trả lời khi BQL hỏi “tháng này GV
nào trễ báo cáo nhiều”. Vinh chỉ ghi sự việc (ngày, điều quy chế, bằng chứng), không bao giờ tính số tiền và không gọi ai là
“lười”, “kém”.

The other features record what teachers and assistants did not do as the rules (Chương VI) require: lesson reports late, Zoom
link late, weekly plan late, stats late, graded work approved late, hand-graded turn missed, meeting missed. This feature
gathers them each week into one numbered list for the management (BQL) to confirm or dismiss, and answers “which teacher was
late with reports most this month”. Vinh records what happened (date, article, evidence) and never an amount or a label.

## Ai dùng

Chỉ ban quản lý (BQL, quản trị). Giáo viên, trợ giảng và chuyên môn bị từ chối; trong nhóm gia đình thì không có gì lộ ra,
BQL được trả lời qua tin riêng. Danh sách chỉ gửi vào nhóm điều hành, không bao giờ vào nhóm giáo viên hay nhóm gia đình.

## Khi nào chạy

- Thứ 2, 09:00 đến 13:00 (`weekly`): một danh sách đánh số vào nhóm điều hành, gồm mọi việc thật (không phải ở chế độ nháp)
  còn chờ mà chưa từng nằm trong một danh sách thứ 2, nhóm theo từng người, mỗi việc có loại, ngày, điều quy chế, sự việc;
  việc Vinh đã làm thay (ví dụ gửi link Zoom cố định) ghi rõ “Em đã làm thay bước này”. Tuần không có việc nào thì không gửi.
  Quá giờ mà máy tắt thì bỏ qua, không gửi muộn (tin buổi sáng nêu tên).
- Việc nằm trong đúng một danh sách và vẫn chờ sau `staleWeeks` (4) tuần được nhắc lại một lần cuối, ghi rõ, rồi để chờ.
- Một danh sách tối đa `maxItems` (30) việc; phần còn lại sang tuần sau.
- Khi BQL hỏi hoặc trả lời, xem phần Lệnh.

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
| “xác nhận 1, 3”, “xác nhận 1, 3; bỏ 2 vì mất điện”, “xác nhận cô Lan 22/12” / “confirm 1, 3; dismiss 2 because of a power cut” (`lapse.confirm`) | BQL, quản trị | Số theo danh sách gần nhất của người đó (hoặc danh sách thứ 2). Vinh đọc lại tất cả, chờ “đúng”, rồi ghi một lần |
| “bỏ 2 vì mất điện”, “bỏ cô Lan 22/12 vì ốm” / “dismiss 2 because of a power cut” (`lapse.dismiss`) | BQL, quản trị | Như trên; lý do được giữ cùng quyết định |

Số không có trong danh sách, người không rõ, một ngày có hai việc: Vinh không ghi gì và nói cần làm gì tiếp (hỏi danh sách rồi
trả lời theo số). Quyết định có thể đổi: nói lại bằng lệnh kia (“bỏ 2”, sau đó “xác nhận 2”); quyết định sau thay quyết định
trước, cả hai nằm trong nhật ký.

## Tin nhắn mẫu

Vào nhóm điều hành (`language.control`), `weekly-list`: “Danh sách việc chưa làm đúng quy chế (Chương VI) chờ ban quản lý
quyết định, tuần 21/12: 2 việc.
Cô Lan (2 việc):
  1. báo cáo muộn, 17/12: Điều 22: … Buổi học kết thúc lúc 21:45 17/12; báo cáo nhận lúc 09:10 18/12
  2. link Zoom muộn, 18/12: Điều 22: … Em đã làm thay bước này
Trả lời “xác nhận 1, 3; bỏ 2 vì <lý do>” để em ghi lại. Em chỉ ghi sự việc, không tính tiền.” / “Lapses (Chương VI) waiting for the
management's decision, week of 21/12: 2 item(s). …”.

Trả lời “tháng này GV nào trễ báo cáo nhiều”, `list`: “Việc chưa làm đúng quy chế (báo cáo muộn) trong tháng 12/2026, xếp theo số
việc: 3 việc (đã xác nhận 0, chờ 3, đã bỏ 0).
1. Cô Lan: 2 việc (báo cáo muộn 2); đã xác nhận 0, chờ 2, đã bỏ 0 …”.

## Duyệt

`lapse.confirm` và `lapse.dismiss` chỉ tìm các việc, rồi Vinh đọc lại: “Em ghi: xác nhận 2 việc (…); bỏ 1 việc (…), lý do: mất
điện. Đúng không ạ?” và chờ người hỏi nói “đúng” (một lần cho cả tin). Danh sách tuần và câu trả lời “hỏi” chỉ đọc, không cần
duyệt.

## Chế độ

Bắt đầu ở “tự động” (auto) vì chỉ viết cho ban quản lý (`managementOnly`). Ở “nháp” (shadow): danh sách là bản nháp, không lưu
số thứ tự nên chưa xác nhận được, không ghi quyết định nào. Việc ghi nhận từ các tính năng khác ở chế độ nháp không bao giờ
được liệt kê.

## Có thể sai ở đâu

- Chưa có nhóm điều hành được ghim: danh sách chưa gửi, bước chưa được tính là xong; gửi khi nhóm có.
- Tên người lấy từ danh sách thành viên của nhóm điều hành; chưa đọc được thì danh sách ghi mã người đó. Sự việc vẫn đủ.
- Số trong lệnh luôn là của danh sách gần nhất người đó nhận (danh sách thứ 2 hoặc câu trả lời “hỏi” của chính họ): sau khi hỏi
  một danh sách khác, số cũ không còn dùng được cho danh sách thứ 2. Số không có thì Vinh không ghi gì.
- Việc đã ghi chế độ nháp không bao giờ xác nhận được (từ chối, nêu rõ).

## Tắt

Đặt chế độ của “lapses-ledger” về “tắt” ở mục Tính năng của Bảng điều khiển. Sự việc vẫn được các tính năng khác ghi; quyết định
đã lưu vẫn còn. Hỏi và xác nhận không còn, danh sách thứ 2 không gửi.

## Cài đặt

Phạm vi `lapses-ledger`:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `weekly.weekday` / `weekly.at` / `weekly.until` | 1 / 09:00 / 13:00 | ngày và khung giờ gửi danh sách (quá giờ thì bỏ qua) |
| `staleWeeks` | 4 | tuần sau lần liệt kê đầu thì việc còn chờ được nhắc lại một lần cuối |
| `maxItems` | 30 | số việc nhiều nhất trong một danh sách |

## English summary

Every Monday 09:00 (until 13:00, never late) the control group gets one numbered list of the real, still-pending lapse facts that
were never in a weekly list, grouped by person: the kind, the date, the article and the evidence as recorded, with steps Vinh
covered marked. A fact still pending four weeks after its first listing is listed once more, then left pending; at most 30 per
list. BQL (and admin) only: a GV, TA or chuyên môn is refused, a family place gets nothing and BQL is answered by direct message.
“confirm 1, 3; dismiss 2 because of a power cut” is resolved against the asker's latest list, read back once, and on “ok” makes
one decision per item with the reason; or by person and date (“confirm Lan 22/12”). A number not on the list, an unknown person
or a day with two items changes nothing and says what to do. Confirmed facts feed the monthly report; whether a bot reminder counts
as a disciplinary reminder is BQL's decision (Q-22, default no); an amount is never computed. Starts in `auto` because it writes
only to the management; in `shadow` the list is a draft, no numbers are stored and no decision is recorded.
