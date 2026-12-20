# Nhận bài nộp / Homework received (submissions)

## Mục đích

Vinh thay trợ giảng (TA) ghi lại bài tập học viên gửi: ảnh hoặc file bài tập gửi vào nhóm riêng của học viên (hoặc nhóm
chính của lớp) thành một "bài nộp" của học viên đó, biết là bài nào (Workbook, K12, Shadowing, vở ghi...), có nộp muộn
không, và thả 👍 để gia đình biết đã nhận. Giáo viên, trợ giảng và ban quản lý hỏi được "lớp này ai chưa nộp", ghi bài
nhận qua tin riêng, tính bài muộn là đúng hạn, hoặc cho một học viên thêm thời gian. Các tính năng sau (bảng thứ 6, thống
kê thứ 2, nhắc nộp bài, đọc điểm K12) dùng các bài nộp này.

## Ai dùng

- Học viên và phụ huynh: gửi ảnh, file bài tập như hằng ngày; thấy 👍 trên tin của mình. Không phải gõ lệnh gì.
- GV, TA của lớp và BQL: ghi nhận bài, tính đúng hạn, gia hạn (Vinh đọc lại và chờ "đúng"); hỏi ai chưa nộp.
- Chuyên môn: hỏi ai chưa nộp (chỉ xem).

## Khi nào chạy

- **Khi có ảnh hoặc file** (ảnh chụp, PDF, file; không tính link, video, ghi âm) trong một nhóm của lớp đang học, từ một
  người không phải nhân viên:
  - **Nhóm riêng hoặc nhóm 1-1 đã có người xác nhận** (lớp và học viên): bài của học viên của nhóm, ai gửi cũng vậy (điện
    thoại của bố mẹ vẫn tính cho con). Vinh thả 👍 trên tin đầu tiên của bài.
  - **Nhóm riêng chưa ai xác nhận**: Vinh chỉ ghi để theo dõi nội bộ (theo học viên mà bảng tính đoán), không thả cảm xúc,
    không nhắn gì (M23).
  - **Nhóm chính**: bài của con của người gửi, nếu người đó ở đúng một nhóm riêng đã xác nhận của lớp này; Vinh thả 👍,
    không viết gì trong nhóm chính. Không biết là con ai thì không ghi.
  - Ảnh của giáo viên, trợ giảng, BQL, nhân viên và của chính tài khoản không bao giờ là bài nộp.
- **Một bài nộp = một đợt ảnh**: ảnh của cùng một học viên trong cùng một nhóm cách ảnh trước không quá `burstMinutes`
  (2 phút) là cùng một bài; một ảnh có chú thích nói loại khác ("K12" sau khi đã gửi "workbook") thì thành bài mới. Bot
  khởi động lại giữa đợt ảnh vẫn ghép đúng vào một bài.
- **Nhận ra là bài nào** (rẻ trước): (1) chú thích nói loại bài ("K12", "TAK12", "shadowing", "vở ghi", "workbook", "tóm
  tắt", "vở chữa Workbook", "vở chữa bài viết"): bài loại đó gần hạn nhất; (2) không có chú thích: bài dạng trang (Workbook trước, rồi vở ghi, tóm tắt, bổ trợ,
  kiểm tra) có hạn gần nhất mà học viên chưa nộp; (3) chưa chắc (dưới `minConfidence` 0.7, ví dụ ảnh chụp màn hình không
  chú thích, hoặc nhiều bài cùng loại đang mở): khi đợt ảnh đã yên 2 phút, AI (tầng nhìn ảnh) xem tối đa `visionPages` (3)
  ảnh và chỉ được chọn trong các bài đang mở của lớp, hoặc "không đọc được", hoặc "không phải bài nào".
- **Mỗi phút** Vinh hoàn tất các đợt ảnh đã yên: hỏi AI khi cần, và chuyển ảnh kết quả K12 hoặc Shadowing cho tính năng
  đọc điểm (sự kiện `screenshot.received`).
- **Ba quyển vở** (vở ghi, vở chữa Workbook, vở chữa bài viết): không rõ là quyển nào thì Vinh hỏi em một câu trong nhóm riêng;
  em trả lời tên quyển (trong 24 giờ) thì Vinh xếp lại. Quyển nào đầy đủ, sạch đẹp thì em được khen một câu trong nhóm riêng, mỗi
  quyển một tuần một lần, cả khi ảnh gửi ở nhóm chính.
- **"Em nộp rồi"**: em hoặc phụ huynh báo đã làm xong TAK12, bài trên web (Shadowing, bài tóm tắt) trong nhóm riêng thì Vinh ghi lại
  để thôi hỏi. Đó là lời em, không phải điểm, không tính là đã nộp: danh sách kết quả thật quyết định. Bài giấy thì lời nói chưa đủ,
  Vinh nói còn chưa thấy ảnh nào.
- **Nộp muộn**: bài nhận sau hạn tối thứ 7 (23:59, hoặc hạn riêng của bài nếu muộn hơn, hoặc ngày gia hạn) ghi là nộp
  muộn; bài nhận sau 20:00 chủ nhật được giữ lại nhưng tính là không làm, không chuyển sang tuần sau, trừ khi thầy cô gia hạn
  hoặc ghi nhận. Vinh không bao giờ tự tính là đúng hạn hay tự gia hạn.

## Theo quy định nào

- BS-1 (§7, §9): chốt 20:00 chủ nhật, "em nộp rồi", ba quyển vở. Chỗ khác các điều dưới thì theo BS-1.
- Điều 14: học sinh nạp bài muộn nhất tối thứ 7 hàng tuần.
- Quy trình trợ giảng 3 (đốc thúc học sinh hoàn thành bài tập trong tuần) và 6 (chấm, trả bài: cần biết bài nào đã nhận).
- Thiết kế tính năng §4.1 (`docs/archive/2026-12-18-feature-architecture.md`) và kịch bản §2, §3, §8.B
  (`docs/design/2026-12-20-vinh-scenarios.md`).

## Lệnh

Nói tự nhiên với Vinh (nhóm điều hành, nhóm nhân viên, tin nhắn riêng); Vinh hiểu cả tiếng Việt có dấu, không dấu và
tiếng Anh. Việc ghi hay gia hạn được đọc lại và chỉ làm sau khi chính người hỏi trả lời "đúng" / "correct".

| Việc | Ví dụ | Ai | Ghi chú |
|---|---|---|---|
| Ai chưa nộp (`homework.missing`) | "B2.2 ai chưa nộp workbook?" / "who hasn't submitted workbook B2.2" | GV, TA của lớp; chuyên môn; BQL | Chỉ xem; gõ đúng câu thì chạy ngay. Hỏi trong nhóm có gia đình thì trả lời qua tin riêng. |
| Ghi nhận bài (`submission.mark`) | "Bài K12 của Lê An lớp B2.2 cô nhận qua tin riêng rồi"; "tính đúng hạn workbook cho Minh Hiền B2.2" / "I got An's K12 for B2.2 privately" | GV, TA của lớp; BQL | Không gửi gì cho gia đình. |
| Gia hạn (`submission.extend`) | "Cho Minh Hiền lớp B2.2 nộp K12 đến chủ nhật" / "let Minh in B2.2 hand in K12 by Sunday" | GV, TA của lớp; BQL | Xong thì nhắn nhóm riêng của gia đình (mẫu `extended`). |
| Báo đã làm xong (`homework.claim`) | "em làm xong TAK12 rồi ạ" / "I have finished TAK12" | Học viên, phụ huynh, trong nhóm riêng | Gõ đúng câu thì không cần AI. |

Tên học viên phải khớp danh sách lớp; tên chỉ có tên gọi ("An") hoặc giống nhiều bạn thì Vinh hỏi lại họ tên, không đoán.
Tuần mặc định là tuần này (thứ 2 đến chủ nhật); nói "tuần trước" để xem hoặc ghi tuần trước. Ngày gia hạn: "27/12",
"chủ nhật", "thứ 7".

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/submissions/vi/` và `.../en/`. Gửi theo `language.family` (tiếng Việt), xưng hô theo
cài đặt `persona` của nhóm gia đình.

- Ảnh không đọc được (`unreadable`), một lần cho mỗi bài nộp, chỉ trong nhóm riêng hoặc 1-1 đã xác nhận (cũng dùng khi
  không tải được ảnh):
  ```
  Ảnh bài vừa gửi em chưa xem rõ được. Anh/chị chụp lại rõ hơn (đủ sáng, thẳng trang) rồi gửi vào đây giúp em nhé.
  ```
  ```
  I could not read the homework photos just sent. Please take them again (good light, the page straight) and send them here.
  ```
- Sau khi gia hạn (`extended`), trong nhóm riêng của gia đình:
  ```
  Hiền ơi, thầy cô cho em nộp K12 đến hết ngày 27/12 nhé.
  ```
  ```
  Hiền, your teacher has given you until the end of 27/12 for K12.
  ```
- Không rõ quyển vở nào (`which-book`): "Hiền ơi, em vừa gửi vở ghi hay vở chữa Workbook thế? Em nhắn thầy một câu để thầy ghi cho
  đúng nhé." / "Hiền, is what you just sent your notebook or your Workbook corrections? Tell me so it is recorded right."
- Khen vở (`neat-good`, `neat-clear`, luân phiên theo tuần): "Rất tốt!" / "Very good!"; "Em ghi bài rõ ràng, sạch đẹp." / "Your notes
  are clear and neat."
- Em báo xong (`claimed`): "Thế là tốt rồi, thầy ghi nhận em đã xong TAK12 nhé." / "Well done, I have noted that TAK12 is done."; phụ
  huynh báo: "Dạ em ghi nhận con đã xong TAK12 rồi ạ."; bài giấy: "Thầy chưa thấy ảnh Workbook, em chụp gửi vào nhóm này giúp thầy nhé."
- Trả lời cho nhân viên (song ngữ theo `language.staff` / `language.control`), ví dụ "Ai chưa nộp":
  ```
  Lớp B2.2, tuần 21/12–27/12 (3 học viên):
  - K12 (K12 buổi 12 (21/12), hạn 24/12): thiếu 3/3: Phạm Minh Hiền, Lê An, Trần Hà
  - Workbook (Workbook buổi 12 (21/12), hạn 25/12): thiếu 2/3: Lê An, Trần Hà
  ```

Phản hồi 👍 là cảm xúc trên tin của gia đình, không phải tin nhắn.

## Duyệt

- Ghi nhận bài và gia hạn: người hỏi trả lời "đúng" sau khi Vinh đọc lại. Ở chế độ "cần duyệt" (confirm), BQL duyệt
  thêm ở nhóm điều hành (mã #A) trước khi ghi.
- "Ai chưa nộp" chỉ xem, không cần duyệt.

## Chế độ

- **Nháp** (mặc định): vẫn ghi bài nộp (để thống kê thử), nhưng 👍 và câu nhờ chụp lại chỉ là bản nháp; ghi nhận bài và
  gia hạn trả lời "(Chế độ thử: chưa ghi gì.)" và không đổi gì, câu nhắn gia đình sau gia hạn là bản nháp.
- **Cần duyệt**: như tự động, nhưng ghi nhận bài và gia hạn chờ BQL duyệt.
- **Tự động**: thả 👍, nhắn câu nhờ chụp lại, ghi và gia hạn ngay sau "đúng".
- **Tắt**: không ghi gì.

## Có thể sai ở đâu

- **Xếp nhầm bài**: quy tắc đoán theo hạn gần nhất; GV, TA sửa bằng "ghi nhận bài" (loại bài đúng). Bài chưa xếp được vào
  bài nào được nêu trong "ai chưa nộp" (dòng "… bạn gửi ảnh mà em chưa xếp được").
- **AI tắt, hết ngân sách hoặc lỗi**: giữ cách quy tắc đã đoán (có thể "chưa xếp được"), không nhắn gì, không lỗi.
- **Không tải được ảnh** (Zalo không còn ảnh, quá 15 MB): nhắn một câu nhờ gửi lại (chỉ nhóm riêng đã xác nhận).
- **Phụ huynh ở nhiều nhóm riêng của lớp** (hai con cùng lớp) gửi ảnh vào nhóm chính: không biết của con nào nên không ghi.
- **Lớp không có bài nào trong hệ thống** (kế hoạch tuần chưa có, chưa có báo cáo buổi học): bài vẫn được ghi nhưng không
  gắn với bài nào.
- **Ảnh không phải bài tập** gửi vào nhóm riêng vẫn được ghi là bài nộp (chưa gắn bài nếu AI nói "không phải bài nào").

## Tắt

Đặt chế độ của "submissions" về "tắt" ở mục Tính năng của Bảng điều khiển. Khi tắt, ảnh gửi đến không được ghi: bảng thứ
6, thống kê và nhắc nộp bài sẽ coi như chưa ai nộp.

## Cài đặt

Phạm vi `submissions` (mặc định trong `packs/linglot/config/defaults.yaml`; đổi được cho từng lớp ở Bảng điều khiển, mục
Cài đặt, "Sửa cài đặt"):

- `burstMinutes` (2): số phút giữa các ảnh vẫn tính là cùng một bài nộp.
- `minConfidence` (0.7): độ chắc chắn tối thiểu để tự xếp bài theo quy tắc; thấp hơn thì nhờ AI xem ảnh.
- `visionPages` (3): số ảnh tối đa AI xem cho mỗi bài nộp.
- `praiseNeat` (bật): khen vở sạch đẹp trong nhóm riêng; mỗi ảnh vở cần một lượt AI xem.
- `neatConfidence` (0.8): AI phải chắc từ mức này mới khen.
