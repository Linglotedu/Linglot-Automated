# Ghi nhớ của Vinh / Vinh's notes (knowledge-notes)

## Mục đích

Ban quản lý dặn Vinh một điều để Vinh tự trả lời các lần sau, ví dụ “ghi nhớ: khối B2 nghỉ Tết từ 25/1 đến 5/2”. Khi
phụ huynh hỏi đúng điều đó, Vinh trả lời từ ghi nhớ thay vì chuyển cho thầy cô. Thầy cô trả lời một câu hỏi của gia đình
qua Vinh xong, Vinh hỏi có lưu câu đó cho lớp không, để lần sau khỏi phải hỏi lại.

The management tells Vinh something to answer next time ("remember: B2 classes are off for Tết from 25/1 to 5/2"). When a
parent asks exactly that, Vinh answers from the note instead of passing the question on. After a teacher answers a
family's question through Vinh, Vinh offers to keep that answer for the class.

## Ai dùng

- Ban quản lý (BQL), quản trị viên: ghi nhớ, xem, bỏ ghi nhớ.
- Chuyên môn: ghi nhớ điều chuyên môn (luôn chỉ nội bộ), xem.
- Giáo viên, trợ giảng: xem và hỏi những điều của lớp mình và điều chung; sau khi trả lời gia đình qua Vinh thì được hỏi
  có lưu không.
- Phụ huynh, học viên: nghe câu trả lời từ ghi nhớ (chỉ ghi nhớ dành cho gia đình, đúng lớp, còn hạn).

## Khi nào chạy

- Khi BQL nhắn “ghi nhớ: …” (ở bất cứ đâu; trong nhóm của gia đình thì Vinh trả lời riêng qua tin nhắn).
- Khi phụ huynh hỏi một câu chung về lớp (lịch, nghỉ lễ, cách nộp bài…) hoặc một câu Vinh định chuyển cho thầy cô: Vinh
  xem ghi nhớ trước (tính năng “Trả lời gia đình” và “Chuyển tin gia đình cho thầy cô”).
- Khi thầy cô hoặc BQL trả lời một câu hỏi của gia đình bằng mã #H…: Vinh hỏi người đó có lưu không.

## Theo quy định nào

Điều 9.3 (trả lời tin nhắn PH kịp thời), Điều 12.4 (trả lời PH/HS kịp thời trong phạm vi trách nhiệm; vấn đề vượt thẩm
quyền phải chuyển GV/BQL). Học phí, hoàn tiền, nhân sự, khiếu nại luôn do người trả lời (Kế hoạch Giai đoạn 4, quyết định
5).

Cách Vinh hiểu một ghi nhớ:

- **Phạm vi** lấy từ câu: có mã lớp (“lớp B2.2”) thì chỉ lớp đó; có khối (“lớp B2”, “khối B2”) thì cả khối; không có thì
  mọi lớp. Nhắc hai lớp hoặc hai khối: Vinh hỏi lại, không lưu.
- **Ai được nghe**: gia đình, trừ khi câu nói về học phí, hoàn tiền, nhân sự, khiếu nại (luôn chỉ nội bộ, dù hỏi thế nào),
  câu ghi “nội bộ” / “chỉ cho giáo viên”, hoặc người ghi là chuyên môn.
- **Thời hạn**: ngày cuối cùng trong câu (“từ 25/1 đến 5/2” thì dùng đến hết 05/02); không có ngày thì dùng đến khi bỏ.
  Ngày đã qua: Vinh không lưu.
- Khi trả lời gia đình: AI chỉ **chọn** ghi nhớ khớp câu hỏi (từ 0,8 trở lên, nhiều nhất 30 ghi nhớ một lần); câu trả lời
  là chính lời ghi nhớ, được viết lại cho gia đình rồi kiểm tra: có thêm ngày, giờ, số, tên nào không có trong ghi nhớ thì
  Vinh gửi nguyên văn ghi nhớ. Không ghi nhớ nào khớp thì chuyển thầy cô như trước.

## Lệnh

| Câu gõ (tiếng Việt / English) | Ai | Ghi chú |
|---|---|---|
| “ghi nhớ: lớp B2 nghỉ Tết từ 25/1 đến 5/2”, “Vinh nhớ giúp chị: …” / “remember: …” (`knowledge.remember`) | BQL, quản trị viên, chuyên môn | Vinh lưu ngay bằng đúng lời người nói, rồi nói lại phạm vi, ai được nghe, thời hạn và cách bỏ |
| “Vinh đang ghi nhớ những gì”, “danh sách ghi nhớ” / “what do you remember” (`knowledge.list`, chỉ xem, đoán khi gõ sai) | BQL, chuyên môn, GV, TA (lớp mình và điều chung) | |
| “bỏ ghi nhớ số 3” / “forget note 3” (`knowledge.forget`) | BQL, quản trị viên | Bỏ ngay và nói lại nội dung; tả bằng lời cũng được (“quên chuyện nghỉ Tết đi”) |
| Câu hỏi tự nhiên, ví dụ “lớp B2 nghỉ Tết khi nào?” / “when are B2 classes off for Tết?” (`knowledge.ask`, chỉ xem) | BQL, chuyên môn, GV, TA | Trả lời nguyên văn ghi nhớ kèm số; không có thì nói chưa có |
| (Vinh tự hỏi sau khi chuyển lời trả lời #H… cho gia đình) “ok” (`knowledge.keep`) | người vừa trả lời | Lưu cho lớp đó, cho gia đình, 90 ngày |

## Tin nhắn mẫu

Mọi tin dưới đây gửi riêng cho người hỏi (`language.staff` hoặc `language.control`).

Đọc lại khi ghi nhớ: “Em ghi nhớ điều này nhé:
“lớp B2 nghỉ Tết từ 25/1 đến 5/2”
Phạm vi: khối B2. Ai được nghe: trả lời được cả phụ huynh, học viên. Thời hạn: dùng đến hết 05/02/2027.
Đúng không ạ?” / “I will remember this: … Scope: B2 classes. Who may hear it: may answer parents and students. Time: used
until the end of 05/02/2027. Is that right?”

`saved`: “Em đã ghi nhớ (số 3): “…” Phạm vi: … Ai được nghe: … Thời hạn: … Muốn bỏ thì nhắn “bỏ ghi nhớ số 3”.” / “I will
remember this (no. 3): …”.

`list`: “Em đang ghi nhớ 2 điều:
- Số 3 (khối B2; trả lời được cả phụ huynh, học viên; dùng đến hết 05/02/2027): “Khối B2 nghỉ Tết từ 25/1 đến 5/2”
Bỏ một điều thì nhắn “bỏ ghi nhớ số <số>”; thêm thì nhắn “ghi nhớ: <nội dung>”.” / “I remember 2 things: …”.

`forgotten`: “Em đã bỏ ghi nhớ số 3: “…”. Từ giờ em không dùng điều này để trả lời nữa.” / “I have dropped note no. 3 …”.

`answer` (cho thầy cô): “Theo ghi nhớ số 3 (khối B2; trả lời được cả phụ huynh, học viên): “…”” / “From note no. 3 …”.

Đề nghị lưu sau khi chuyển lời: “Em lưu câu này để lần sau tự trả lời gia đình lớp B2.2 nhé?
“Thứ 6 này cô có dạy bù buổi nghỉ không ạ?” → “Có nhé, thứ 6 lớp học bù lúc 20h”
(Dùng 90 ngày, chỉ cho lớp B2.2. Đồng ý thì trả lời “ok”, không thì “không”.)” / “Shall I keep this to answer families of
B2.2 myself next time? …”.

Trả lời gia đình từ ghi nhớ (trong nhóm của gia đình, `language.family`): câu do AI viết từ ghi nhớ và đã kiểm tra, hoặc
nguyên văn: “Dạ em gửi gia đình thông tin của trung tâm: “Khối B2 nghỉ Tết từ 25/1 đến 5/2” ạ.” / “Here is what the centre
has told us: “…”.”

## Duyệt

Ghi nhớ thì Vinh lưu ngay và nói lại đã lưu gì. Bỏ ghi nhớ cũng làm ngay. Lưu câu trả lời cho gia đình: Vinh hỏi đúng người vừa trả lời (mã #A…), chờ “ok” (hoặc “đồng ý”), “không” thì
thôi. Câu đề nghị lưu chỉ hỏi một lần cho mỗi mã #H, và chỉ hỏi người đã trả lời.

## Chế độ

Tính năng chỉ viết cho người hỏi (`managementOnly`), nên bắt đầu ở “tự động” (auto). Ở “nháp” (shadow): đọc lại vẫn hiện
nhưng không lưu, không bỏ ghi nhớ nào. Câu trả lời cho gia đình theo chế độ của “Trả lời gia đình” (family-qa) và “Chuyển
tin gia đình cho thầy cô” (handoff): ở nháp thì chỉ là bản nháp. Khi handoff ở nháp, Vinh không đề nghị lưu.

## Có thể sai ở đâu

- AI tắt, hết ngân sách hay lỗi: không dùng ghi nhớ, câu hỏi chuyển thầy cô như trước.
- AI viết thêm ngày, giờ, số hay tên không có trong ghi nhớ: Vinh gửi nguyên văn ghi nhớ.
- Ghi nhớ về riêng một học viên mà để cho gia đình: Vinh có thể nói cho gia đình khác cùng lớp. Đừng ghi nhớ chuyện riêng
  của một bạn; dùng “nhắn gia đình <tên> lớp <lớp>: …”.
- Lời trả lời lưu từ #H… là câu hỏi và lời thầy cô ghép lại (“câu hỏi → trả lời”); câu hỏi về riêng một bạn thì trả lời
  “không” khi được hỏi lưu.
- Học phí, hoàn tiền, nhân sự, khiếu nại: luôn chỉ nội bộ, kể cả ghi nhớ cũ được sửa tay thành “gia đình”.
- Ghi nhớ hết hạn hoặc đã bỏ: không bao giờ dùng lại (vẫn giữ trong dữ liệu, có ai bỏ và lúc nào).

## Tắt

Đặt chế độ của “knowledge-notes” về “tắt” ở mục Tính năng của Bảng điều khiển: không ghi nhớ, xem, bỏ được nữa, không đề
nghị lưu, và Vinh ngừng trả lời gia đình từ ghi nhớ ngay (câu hỏi lại chuyển thầy cô như trước). Các ghi nhớ đã lưu vẫn
còn; bật lại thì dùng tiếp những điều còn hạn.

## Cài đặt

Phạm vi `knowledge-notes` (ghi đè được theo lớp):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `offerAfterRelay` | true | sau khi thầy cô trả lời gia đình qua Vinh, hỏi có lưu câu trả lời cho lớp không |
| `keepDays` | 90 | câu trả lời lưu như vậy dùng trong bấy nhiêu ngày |

Ngưỡng chọn ghi nhớ (0,8) và số ghi nhớ đưa cho AI một lần (30) cố định trong mã (`src/conversation/notes.ts`).
