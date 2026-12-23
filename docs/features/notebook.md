# Sổ tay của Vinh / Vinh's notebook (notebook)

## Mục đích

Để Vinh làm việc như một trợ giảng thật: chưa rõ thì hỏi đúng người và đợi; được dặn cách làm thì làm theo; nhớ những điều
giúp nói chuyện với từng người; hẹn nhắc thì nhắc; việc chưa làm được thì ghi lại để Tri xem sau.

## Ai dùng

Ban quản lý, giáo viên, trợ giảng dặn và trả lời Vinh qua Zalo. Ban quản lý xem tất cả ở trang **Sổ tay** trên Bảng điều
khiển. Các tính năng khác dùng chung `pack.notebook` để hỏi và ghi lại.

## Khi nào chạy

- **Hỏi**: câu cho cùng một người gộp trong 2 phút thành một tin, gắn thẻ người cần trả lời; câu về một lớp vào nhóm giáo viên
  của lớp (chưa có thì nhắn riêng giáo viên chính), câu cho ban quản lý vào nhóm vận hành.
- **Nhắc lại**: sau 3 giờ làm việc, rồi 9:00 hôm sau; vẫn chưa có thì báo nhóm vận hành một lần. Không hỏi từ 22:30 đến 7:00
  và ngoài giờ làm việc của người đó.
- **Hẹn nhắc**: đến giờ nhắn một lần ở đúng chỗ được nhờ (lặp hằng ngày, thứ 2–6, hằng tuần, hằng tháng được). Máy tắt lúc đó
  thì nhắc muộn và nói giờ đã hẹn.
- **Lời dặn có hạn** tự hết. **Tóm tắt nhóm**: nhóm nói nhiều được tóm tắt nhiều nhất một lần một ngày.
- **Tin buổi sáng** có thêm một dòng khi có câu đang chờ hoặc việc mới ghi lại.

## Theo quy định nào

Điều 9.3 (trả lời kịp thời), Điều 12.4 (vượt thẩm quyền thì chuyển lên).

## Lệnh

Nói tự nhiên; Vinh hiểu theo ý, không cần đúng chữ. Câu trả lời cho câu Vinh hỏi không cần mã hay trích dẫn: Vinh tự nhận ra.

| Ví dụ (Việt / Anh) | Ai | Vinh làm gì |
|---|---|---|
| "Vinh hỏi cô Lan giúp chị tuần sau B1.9 có thi không" / "ask Ms Lan…" (`notebook.ask`) | nhân viên | Hỏi, đợi, báo lại người nhờ |
| "nhắn nhóm giáo viên B1.9 là mai họp lúc 19h" (`notebook.tell`) | nhân viên | Nhắn đúng tin đó vào nhóm giáo viên, không chờ trả lời |
| "lớp B1.9 nhắc bài lúc 20h thôi nhé" (`notebook.adjust`) | giáo viên, trợ giảng cho lớp mình; ban quản lý mọi lớp | Đổi cài đặt (bảng dưới) hoặc giữ làm lời dặn |
| "gọi chị là chị Hoa nhé", "Bin là Gia Bảo lớp B1.9" (`notebook.remember`) | nhân viên; phụ huynh chỉ cách gọi mình và tên ở nhà của con | Nhớ |
| "không phải, ý chị là lớp B1.7" (`notebook.learn`) | nhân viên | Nhớ lần hiểu nhầm 180 ngày |
| "mai 8h nhắc cô gọi phụ huynh bạn Minh" (`notebook.remind`) | nhân viên | Hẹn nhắc |
| "em nhớ gì về lớp B1.9?" (`notebook.recall`), "bỏ cái dặn hôm qua đi" (`notebook.forget`) | nhân viên, phần của mình và lớp mình | Đọc lại, hoặc bỏ và trả cài đặt về như trước |
| việc Vinh chưa làm được, góp ý, phàn nàn (`notebook.note`) | mọi người | Nói thật là chưa làm được, ghi lại |
| "em đang vướng những gì?" (`notebook.list`) | ban quản lý | Kể câu đang chờ và việc cần sửa |

### Cài đặt đổi được bằng lời nói

Chỉ những cái trong `adjustable.ts`: giờ nhắc bài buổi tối (16:00–21:00), hỏi lại lần hai về TAK12 và bài web, nhắc từng loại bài,
số phút nhắc lịch học (10–180), báo giáo viên khi bạn vắng im lặng (3–60 phút), tạm không nhắc một bạn; ban quản lý thêm: số phút
nhắc gửi link (3–60), nhắc báo cáo buổi học. Giáo viên chính, trợ giảng của đúng lớp và ban quản lý đổi được phần của lớp.
Không bao giờ đổi bằng lời nói: chi phí, khóa và mật khẩu, quyền, việc phải duyệt, dừng gửi, giờ im lặng.

Ai nói thì nghe ai: ban quản lý, rồi giáo viên chính, rồi trợ giảng. Người dưới dặn ngược người trên thì Vinh chưa đổi, nói ai
đã dặn và hỏi lại.

### Vinh nhớ gì, ai được nghe

Lời dặn, về một người, lần bị sửa, tóm tắt nhóm. Không nhớ chuyện tiền, sức khỏe, gia đình, nhận xét về học viên. Trong nhóm có
gia đình chỉ dùng: tóm tắt của chính nhóm đó, tên ở nhà và ngày nghỉ của đúng bạn đó, cách gọi do chính phụ huynh nói, lời dặn
ghi rõ là nói với phụ huynh được. Nhận xét của nhân viên không bao giờ sang nhóm gia đình. Khi một công cụ chưa làm được điều
nhân viên nói (lớp chưa có danh sách…), Vinh giữ lời đó cho lớp 60 ngày, không hiện cho gia đình.

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/notebook/` (`ask`, `follow-up`, `escalate`, `thanks`, `answer-back`, `done`), ví dụ `ask`:
"Chị Lan ơi, em hỏi chút: Tuần sau lớp B1.7 có thi giữa kỳ không? (để em nhắc các bạn ôn)".

Trang **Sổ tay**: câu đang chờ; điều Vinh đang nhớ và làm theo (bỏ, sửa, trả về như trước); việc cần sửa (đánh dấu xong thì Vinh
báo người đã nhờ). Nút **Chép cho người làm phần mềm** cho chữ thuần đã bỏ tên, mã, lớp, đường dẫn.

## Duyệt

Không có. Vinh làm ngay rồi nói lại đã đổi gì; "bỏ cái vừa rồi" là về như trước.

## Chế độ

Bắt đầu ở "tự động". Ở "nháp" chỉ câu hỏi gửi cho người khác là bản nháp; lời dặn và ghi chú vẫn được làm theo.

## Có thể sai ở đâu

- **Câu trả lời Vinh không nhận ra**: câu vẫn mở, Vinh nhắc lại. Gắn thẻ Vinh hoặc trích câu hỏi là chắc nhất. AI tắt thì câu trả
  lời không gắn thẻ chưa được đọc.
- **Lớp chưa có hoặc có hai nhóm giáo viên**: nhắn riêng giáo viên chính.
- **Hai lời dặn cùng ý**: Vinh giữ cả hai; bỏ bớt ở trang Sổ tay.
- **Bản chép còn sót tên lạ**: đọc lướt trước khi gửi đi.

## Tắt

Trang Tính năng, "Sổ tay của Vinh" → Tắt. Câu hỏi ngừng, lời dặn không còn được đọc; cài đặt đã đổi giữ nguyên đến khi trả về.

## Cài đặt

Phạm vi `notebook`:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `batchMinutes` | 2 | gộp các câu hỏi cho cùng một người |
| `followUpAfterMinutes` / `nextDayAt` / `escalateAfterMinutes` | 180 / 09:00 / 180 | nhắc lại, nhắc hôm sau, báo nhóm vận hành |
| `nightFrom` / `nightTo` | 22:30 / 07:00 | không hỏi trong khoảng này |
| `summaries` | bật | tóm tắt nhóm đang hoạt động |

Cho người viết mã: `pack.notebook` trong `packs/linglot/features/notebook/engine.ts` (`ask`, `cancel`, `note`, `memoryFor`,
`port()` cho bước hội thoại); mỗi `key` là một câu hỏi, một lần.
