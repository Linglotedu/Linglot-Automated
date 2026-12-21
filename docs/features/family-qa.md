# Trả lời gia đình / Answers to families (family-qa)

## Mục đích

**Từ 21/12/2026 (BS-1 §4, §14):** Vinh trả lời gia đình trong nhóm riêng (hoặc nhóm 1-1) của nhà đó, bật sẵn; nhà nào cô bảo "ngừng nhắn nhà …" thì thôi. Không trả lời trong nhóm chính, kể cả khi được gắn thẻ. Khi tính năng này còn ở "nháp" (chưa "Vinh bắt đầu đi") thì câu trả lời chỉ là bản nháp. Người chưa rõ là ai trong nhóm riêng không được nghe gì về học sinh.

English: families are answered only in their own private group, on from the start unless the management switched that family off; while this feature drafts, so do the answers; never in a class's main group.

Phụ huynh và học viên hỏi Vinh những điều trung tâm đã có sẵn dữ liệu: con đã nộp, còn thiếu bài gì; lịch học sắp tới;
kế hoạch tuần; cách nộp bài, file sách; điểm trong thống kê tuần. Vinh trả lời từ dữ liệu, theo giọng của người đọc, và
không bao giờ nói một điều không có trong dữ liệu: câu trả lời do AI viết được kiểm tra, có số, ngày, giờ, lớp, tên hay
đường link nào không có trong dữ liệu thì Vinh gửi câu mẫu viết sẵn thay vào.

## Ai dùng

- Phụ huynh, học viên và người nhà khác trong **nhóm riêng của gia đình đã được xác nhận** (hoặc nhóm 1-1): hỏi về con
  mình và về lớp. Con luôn được lấy từ nhóm, không bao giờ từ câu hỏi: hỏi tên bạn khác cũng chỉ nhận câu trả lời về con
  của nhóm đó.
- Phụ huynh trong **nhóm chính của lớp**: hỏi về lớp (lịch, kế hoạch tuần, cách nộp bài) thì Vinh trả lời ngay trong nhóm
  lớp; hỏi về riêng con mình (bài, điểm) thì Vinh trả lời trong nhóm riêng của gia đình, trong nhóm lớp chỉ nói một câu
  "Dạ em trả lời gia đình trong nhóm riêng của gia đình ạ."
- GV, TA của lớp, chuyên môn, BQL: cùng các câu hỏi đó, nói rõ lớp và tên học viên (bản dành cho nhân viên).
- BQL: soạn nội dung "Hướng dẫn nộp bài và file sách" cho từng trình độ (mục Cài đặt).

## Khi nào chạy

Khi có người hỏi. Trong nhóm riêng, câu hỏi có gắn thẻ Vinh được trả lời ngay; câu không gắn thẻ được trả lời sau
`qa.pgAnswerAfterMinutes` (10) phút nếu chưa có thầy cô nào trả lời trước (lớp gia đình của lõi, Task 1). Trong nhóm lớp
Vinh chỉ trả lời khi được gắn thẻ. Mọi câu trả lời chỉ đi ra khi công tắc "trả lời gia đình" (`directory.voiceOn`)
đang bật.

Khi thống kê tuần của một lớp được gửi lên nhóm chính (sự kiện `stats.posted`, tính năng thống kê thứ 2), Vinh ghi lại
tuần đó: từ lúc đó gia đình mới được báo điểm của tuần ấy.

## Theo quy định nào

- Điều 9.3, Điều 12.4: trả lời tin nhắn phụ huynh, học sinh kịp thời; việc vượt thẩm quyền chuyển GV/BQL.
- Điều 10.2: gửi file sách, tài liệu, hướng dẫn làm bài và nộp bài.
- Điều 14: hạn nộp bài, thống kê tuần gửi lên nhóm chính.
- Kịch bản `docs/design/2026-12-20-vinh-scenarios.md` §1, §2, §7, §11.5–11.6.

## Lệnh

Không có câu lệnh phải gõ đúng mẫu: Vinh hiểu câu nói tự nhiên (AI nhanh chọn công cụ). Các công cụ:

| Công cụ | Ví dụ | Ai, ở đâu |
|---|---|---|
| `homework.status` | "Con em tuần này còn thiếu bài gì không ạ?" / "Is my child missing any homework this week?" | Gia đình, trong nhóm riêng; hỏi ở nhóm lớp thì trả lời ở nhóm riêng |
| `schedule.next` | "Lịch học tuần này thế nào ạ? Lễ có nghỉ không?" / "Where's tonight's Zoom link?" | Gia đình, nhóm riêng hoặc nhóm lớp |
| `week.plan` | "Tuần này các con học gì ạ?" / "What are the children learning this week?" | Gia đình, nhóm riêng hoặc nhóm lớp |
| `howto` | "Cho em xin file sách / hướng dẫn nộp bài" / "Can I have the book files?" | Gia đình, nhóm riêng hoặc nhóm lớp |
| `scores.mine` | "Điểm workbook tuần trước của cháu bao nhiêu?" / "What was my child's workbook score last week?" | Gia đình, nhóm riêng; hỏi ở nhóm lớp thì trả lời ở nhóm riêng |
| `homework.status.staff` | "Minh lớp B2.2 tuần này còn thiếu bài gì?" | GV, TA của lớp, chuyên môn, BQL |
| `schedule.next.staff` | "B2.2 tuần này học những buổi nào?" | như trên |
| `week.plan.staff` | "Kế hoạch tuần này của B2.2 đã đăng chưa?" | như trên |
| `howto.staff` | "Hướng dẫn nộp bài của lớp B2.2 đang là gì?" | như trên |
| `scores.mine.staff` | "Điểm của An lớp B2.2 mấy tuần nay thế nào?" | như trên (gồm cả điểm tuần này, tuần trước chưa gửi nhóm lớp, ghi rõ "chưa gửi nhóm lớp") |

Nhân viên hỏi trong nhóm gia đình thì câu trả lời đi qua tin nhắn riêng, như mọi câu chỉ để xem.

Những điều Vinh **không** làm: cho đáp án bài tập; nói về bạn khác; nói học phí; hứa (gia hạn, đổi lịch, đổi lớp); nhận xét
năng lực của con; gửi link Zoom từ trí nhớ (chỉ nói cô đã gửi link trong nhóm lớp lúc mấy giờ).

## Tin nhắn mẫu

Câu mẫu (gửi khi AI tắt, hết ngân sách, lỗi, hoặc câu AI viết có điều không có trong dữ liệu). Gia đình đọc theo
`language.family` (mặc định tiếng Việt), nhân viên theo `language.staff`. Thư mục `packs/linglot/templates/family-qa/`.

- `status`: "Dạ tuần 21/12–27/12, Hiền đã nộp Workbook; còn thiếu K12 (hạn thứ 5, 24/12) ạ." / "For the week 21/12–27/12,
  Hiền has handed in Workbook; still has to hand in K12 (due Thursday 24/12)." Bài nộp muộn ghi "(nộp muộn)"; bài được gia
  hạn ghi "(được gia hạn đến …)".
- `schedule`: "Dạ lớp B2.2 học thứ 2, 21/12 lúc 20:00; thứ 5, 24/12 lúc 20:00 ạ. Lớp nghỉ từ 25/01 đến 05/02. Link buổi học
  hôm nay cô đã gửi trong nhóm lớp lúc 19:45 ạ." / "Class B2.2 has lessons on Monday 21/12 at 20:00; … The teacher posted
  today's lesson link in the class group at 19:45."
- `week-plan`: kế hoạch đúng như đã đăng; chưa đăng: "Dạ kế hoạch tuần 21/12–27/12 của lớp B2.2 cô sẽ gửi lên nhóm lớp sớm
  ạ." / "The teacher will post the plan of class B2.2 for the week 21/12–27/12 in the class group soon."
- `scores`: "Dạ điểm của Hiền: tuần 14/12–20/12: K12 Hoàn thành (15/20), Workbook 8 ạ." / "Hiền's scores: week
  14/12–20/12: K12 Hoàn thành (15/20), Workbook 8."; chưa gửi: "Dạ thống kê điểm của lớp B2.2 chưa được gửi lên nhóm lớp ạ;
  khi cô duyệt xong, thống kê sẽ có trên nhóm lớp."
- `howto`: đúng nguyên văn nội dung BQL đã soạn (không qua AI). Chưa soạn: `howto-missing` "Dạ em đã nhờ cô phụ trách gửi
  hướng dẫn cho gia đình ạ." / "I have asked the person in charge to send you the instructions." và một cảnh báo cho BQL.
- `elsewhere` (trong nhóm lớp): "Dạ em trả lời gia đình trong nhóm riêng của gia đình ạ." / "I have answered you in your
  family's private group."
- `own-only` (người hỏi trong nhóm lớp chưa có nhóm riêng được xác nhận): "Dạ thông tin của từng bạn em chỉ gửi riêng trong
  nhóm riêng của gia đình ạ." / "I share a student's own information only in their family's private group."

## Duyệt

Không cần duyệt: mọi công cụ chỉ đọc và trả lời. Không có câu đọc lại, câu "Ý cô là…?" hay mã duyệt nào hiện ra trước
gia đình.

## Chế độ

- **Nháp** (mặc định): câu trả lời là bản nháp, không gửi (kể cả câu Vinh định gửi vào nhóm riêng khi được hỏi ở nhóm lớp).
- **Cần duyệt**, **Tự động**: trả lời như trên (không có gì phải duyệt).
- **Tắt**: Vinh không trả lời các câu hỏi này.

## Có thể sai ở đâu

- **AI viết thêm điều không có** (ngày, giờ, số, tên, lớp, link): bị chặn, Vinh gửi câu mẫu. Việc kiểm tra cố ý khắt khe:
  một từ viết hoa lạ cũng làm Vinh dùng câu mẫu (an toàn hơn).
- **AI nói sai tình trạng bài hoặc tự hứa** (dữ liệu ghi Workbook "chưa nộp" mà câu viết "đã nộp"; "cô sẽ cho con nộp
  muộn", "cho phép", "gia hạn", "will", "allow"): bị chặn dù không có số hay tên nào lạ. Mỗi vế câu được đọc riêng: chữ
  đã nộp / chưa nộp, thiếu / muộn / gia hạn phải đúng với từng bài vế đó nêu (không nêu bài nào thì phải đúng với mọi bài);
  lời hứa hay cho phép chỉ được nói khi dữ liệu đã có (một bài được gia hạn thật). Có nghi ngờ là Vinh dùng câu mẫu.
- **AI tắt, hết ngân sách, lỗi**: câu mẫu.
- **Nhóm riêng chưa được xác nhận**: Vinh im lặng (lớp gia đình của lõi chỉ chạy ở nhóm đã xác nhận, M23).
- **Phụ huynh hỏi trong nhóm lớp mà có hai con trong lớp, hoặc chưa có nhóm riêng được xác nhận**: Vinh không đoán con
  nào, chỉ nói thông tin riêng được gửi trong nhóm riêng.
- **Chưa có thống kê nào được gửi** (tính năng thống kê thứ 2 chưa chạy): gia đình chỉ nghe "chưa được gửi lên nhóm lớp".
- **Kế hoạch tuần do người đăng tay**: Vinh không biết nội dung, chỉ nói cô đã gửi trong nhóm lớp.
- **Chưa soạn hướng dẫn cho trình độ của lớp**: câu `howto-missing` và một cảnh báo cho BQL (mỗi trình độ một lần).

## Tắt

Đặt chế độ của "family-qa" về "tắt" ở mục Tính năng của Bảng điều khiển. Gia đình hỏi thì không được Vinh trả lời; cảnh
báo "cần người trả lời" và đồng hồ 2 giờ vẫn chạy như trước.

## Cài đặt

Phạm vi `family-qa` (mặc định trong `packs/linglot/config/defaults.yaml`; sửa ở Bảng điều khiển, mục Cài đặt, "Sửa cài
đặt"; có thể khác cho từng lớp):

- `howto.A2`, `howto.B1`, `howto.B2`, `howto.C1`, `howto.IELTS` (trống): nội dung gửi gia đình khi hỏi cách nộp bài, file
  sách, cho lớp ở trình độ đó; tối đa 1500 chữ, có thể chứa đường link. Trống thì Vinh nhờ người trả lời.

Thời gian chờ trước khi trả lời câu không gắn thẻ (`qa.pgAnswerAfterMinutes`) và công tắc trả lời gia đình
(`directory.voiceOn`) là cài đặt của lõi.
