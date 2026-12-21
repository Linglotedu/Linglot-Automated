# Sổ tay của Vinh / Vinh's notebook (notebook)

## Mục đích

Để Vinh làm việc như một trợ giảng thật: chưa rõ thì hỏi đúng người và đợi; được dặn cách làm thì làm theo; nhớ những điều
giúp nói chuyện với từng người; việc chưa làm được thì ghi lại để Trí xem sau.

## Ai dùng

Ban quản lý, giáo viên, trợ giảng dặn và trả lời Vinh qua Zalo. Ban quản lý xem tất cả ở trang **Sổ tay** trên Bảng điều
khiển. Các tính năng khác dùng chung `pack.notebook` để hỏi và ghi lại.

## Khi nào chạy

- **Hỏi**: các câu cho cùng một người được gộp trong 2 phút rồi gửi thành một tin, gắn thẻ người cần trả lời. Câu cho một lớp
  vào nhóm giáo viên của lớp (chưa có nhóm thì nhắn riêng giáo viên chính); câu cho ban quản lý vào nhóm vận hành.
- **Nhắc lại**: sau 3 giờ làm việc; rồi 9:00 hôm sau; 3 giờ làm việc nữa vẫn chưa có thì báo nhóm vận hành một lần. Không hỏi,
  không nhắc từ 22:30 đến 7:00 và ngoài giờ làm việc của người đó.
- **Lời dặn có hạn** tự hết, cài đặt về như trước.
- **Tóm tắt nhóm**: mỗi giờ xem nhóm nào nói chuyện nhiều; mỗi nhóm nhiều nhất một lần AI loại rẻ một ngày (sớm hơn chỉ khi có
  từ 40 tin mới).
- **Tin buổi sáng** có thêm một dòng khi có câu đang chờ hoặc có việc mới ghi lại.

## Theo quy định nào

Điều 9.3 (trả lời kịp thời), Điều 12.4 (vượt thẩm quyền thì chuyển lên). Cách nhớ và nghe lời dặn: quyết định của Tri,
20/12/2026.

## Lệnh

Nói tự nhiên, không cần đúng câu chữ. Hai câu dùng được cả khi AI tắt: “em đang vướng những gì”, “em nhớ gì về lớp B1.9”.

| Câu nói, ví dụ (Việt / Anh) | Ai | Vinh làm gì |
|---|---|---|
| “Vinh hỏi cô Lan giúp chị tuần sau B1.9 có thi không” / “ask Ms Lan…” (`notebook.ask`) | nhân viên | Hỏi, đợi, báo lại người nhờ |
| câu trả lời, không cần mã hay trích dẫn (`notebook.answer`) | người được hỏi, giáo viên của lớp, ban quản lý | Ghi lại, cảm ơn, làm theo |
| “lớp B1.9 nhắc bài lúc 20h thôi nhé” / “for B1.9 remind at 8 pm” (`notebook.adjust`) | giáo viên, trợ giảng cho lớp mình; ban quản lý cho mọi lớp; ai cũng được dặn cách Vinh nói với mình | Đổi cài đặt, hoặc giữ làm lời dặn |
| “gọi chị là chị Hoa nhé”, “Bin là Gia Bảo lớp B1.9” (`notebook.remember`; gia đình: `notebook.familyRemember`) | nhân viên; phụ huynh chỉ cách gọi mình và tên ở nhà của con, trong nhóm riêng | Nhớ, không nói gì thêm |
| “không phải, ý chị là lớp B1.7” (`notebook.learn`) | nhân viên | Nhớ lần hiểu nhầm đó 180 ngày |
| “em nhớ gì về chị?” / “what do you remember about me?” (`notebook.recall`) | nhân viên, phần của mình và lớp mình | Đọc lại, có số |
| “bỏ cái dặn hôm qua đi”, “quên cái đó đi” (`notebook.forget`) | người đã dặn, người được nhớ, hoặc người có quyền ngang hay cao hơn | Bỏ; cài đặt về như trước |
| việc Vinh chưa làm được, góp ý, phàn nàn (`notebook.note`; gia đình: `notebook.familyNote`) | mọi người | Nói thật là chưa làm được và ghi lại |
| “em đang vướng những gì?”, “có ai góp ý gì không?” (`notebook.list`) | ban quản lý | Kể các câu đang chờ và việc cần sửa |

### Cài đặt đổi được bằng lời nói

Chỉ những cái này (`adjustable.ts`); thêm một cái là thêm một dòng ở đó.

| Cài đặt | Ai đổi | Trong khoảng |
|---|---|---|
| Giờ nhắc bài buổi tối ở nhóm riêng (`homework-reminder-time`) | lớp | 16:00–21:00 |
| Hỏi lại lần hai trong tối về TAK12 và bài trên web (`homework-second-ask`) | lớp | bật, tắt |
| Có nhắc từng loại bài không (`remind-workbook`, `-k12`, `-shadowing`, `-summary`, `-notebook`, `-workbook_fix`, `-writing_fix`, `-supplementary`) | lớp | bật, tắt |
| Nhắc lịch học trước giờ học (`lesson-reminder-minutes`) | lớp | 10–180 phút |
| Bạn vắng, muộn im lặng bao lâu thì báo giáo viên (`late-student-minutes`) | lớp | 3–60 phút |
| Tạm không nhắc một bạn (`pause-student-reminders`) | lớp | đến một ngày |
| Nhắc gửi link trước giờ học, sau giờ đó tính là muộn (`link-reminder-minutes`) | ban quản lý | 3–60 phút |
| Nhắc báo cáo buổi học (`report-reminder-minutes`) | ban quản lý | 15 phút trở lên, trước giờ ghi nhận trễ |

Giờ của bảng thứ 6 và thống kê thứ 2 không đổi bằng lời nói.

“Lớp” là giáo viên chính và trợ giảng của đúng lớp đó, và ban quản lý. **Không bao giờ đổi bằng lời nói**, ai bảo cũng vậy: chi
phí, khóa và mật khẩu, quyền, việc phải duyệt, giai đoạn thử, dừng gửi, giờ im lặng. Vinh nói ai đổi được và ghi lại.

### Ai nói thì nghe ai

Ban quản lý, rồi giáo viên chính, rồi trợ giảng. Lời dặn mới của người ngang hoặc cao hơn thay lời cũ. Người dưới dặn ngược với
người trên thì Vinh chưa đổi, nói ai đã dặn và hỏi có cần hỏi lại người đó không. Bỏ một lời dặn thì lời bị nó thay có hiệu lực
lại. Cài đặt riêng của lớp mà ban quản lý đặt trên Bảng điều khiển được tính là lời của ban quản lý.

## Vinh nhớ gì, và ai được nghe

Một bảng duy nhất, bốn loại: lời dặn (`rule`), về một người (`person`), lần bị sửa (`lesson`), tóm tắt nhóm (`thread`). Tên,
lớp, giáo viên, điểm, điểm danh không chép sang đây. Không nhớ chuyện tiền, sức khỏe, gia đình, nhận xét về học viên; ngày nghỉ
chỉ ghi “nghỉ đến hết …” và tự hết.

Trước mỗi lượt nói, `memoryFor` đưa ra vài điều liên quan nhất (tối đa 1.500 ký tự). **Trong nhóm có gia đình** chỉ có: tóm tắt
của chính nhóm đó, tên ở nhà và ngày nghỉ của đúng bạn đó, cách gọi phụ huynh do chính phụ huynh nói ở nhóm đó, và lời dặn được
ghi rõ là nói với phụ huynh được. Nhận xét của nhân viên không bao giờ sang nhóm gia đình.

## Tin nhắn mẫu

Gửi vào nhóm giáo viên, nhóm vận hành hoặc tin riêng cho nhân viên (ngôn ngữ theo `language.staff`, `language.control`).

- `ask`: “Chị Lan ơi, em hỏi chút: Tuần sau lớp B1.7 có thi giữa kỳ không? (để em nhắc các bạn ôn)” / “Hello, a quick question: …”
- `follow-up`: “Chị Lan xem giúp em câu này với nhé: …” / “Hello, could you look at this one: …”
- `escalate`: “Em hỏi chị Lan từ 21/12 mà chưa có câu trả lời: … Ai nắm được thì nhắn em với nhé.” / “I asked Lan on 21/12 and have no answer yet: …”
- `thanks`: “Vâng, cảm ơn thầy cô.” / “Got it, thank you.”
- `answer-back`: “Chị Lan trả lời rồi ạ. … → Có nhé, thi tối thứ 5” / “Lan answered. … → …”
- `done`: “Chị Lan ơi, cái hôm trước chị nhờ giờ em làm được rồi ạ: …” / “…, I can now do what you asked for the other day: …”

## Trang Sổ tay

Ba phần: câu đang chờ; Vinh đang nhớ và làm theo (ai dặn, lúc nào, nút bỏ hoặc trả về như trước, sửa lời); việc cần sửa (mới và
nhiều người nhắc nhất lên đầu; tình trạng mới, đang sửa, xong; ghi chú). Đánh dấu xong mà tích “để Vinh báo” thì Vinh báo mỗi
người đã nhờ một lần. Nút **Chép cho người làm phần mềm** cho ra chữ thuần đã bỏ tên, mã, lớp, đường dẫn.

## Duyệt

Không có. Vinh làm ngay rồi nói lại đã đổi gì, từ khi nào; nói “bỏ cái vừa rồi” là về như trước.

## Chế độ

Bắt đầu ở “tự động”. Nếu chuyển về “nháp”: chỉ câu hỏi gửi cho người khác là bản nháp; lời dặn, điều cần nhớ và việc chưa làm được vẫn được ghi và làm theo ngay. “Tự
động” thì làm thật.

## Có thể sai ở đâu

- **Trả lời mà Vinh không nhận ra**: câu vẫn mở, Vinh nhắc lại. Gắn thẻ Vinh hoặc trích câu hỏi là chắc chắn nhất. AI tắt thì câu
  trả lời không gắn thẻ chưa được đọc.
- **Lớp chưa có nhóm giáo viên hoặc có hai nhóm**: Vinh nhắn riêng giáo viên chính.
- **Hai lời dặn cùng ý nhưng khác chữ nhiều**: Vinh giữ cả hai; bỏ bớt ở trang Sổ tay.
- **Bản chép còn sót tên lạ** (tên thường viết không hoa, chưa từng nhắn tin): đọc lướt trước khi gửi đi.

## Tắt

Trang Tính năng, “Sổ tay của Vinh” → Tắt. Câu hỏi ngừng, lời dặn không còn được đọc; cài đặt đã đổi thì giữ nguyên đến khi trả về.

## For developers

`pack.notebook` (`packs/linglot/features/notebook/engine.ts`):

- `ask({ key, to: { class } | { person, classId? } | "operations", question, why?, options?, meanwhile?, classId?, onAnswer?: { action, args }, reportTo? })`:
  one key, one question, ever. State the default used meanwhile in `meanwhile`. The answer arrives as the event
  `notebook.answered` and, with `onAnswer`, as `answer` in that action's arguments (run as the person who answered).
  `cancel(key)` when it no longer matters.
- `port()`: the open questions and the memories as plain numbered lines for the conversation step
  (`PackDef.conversation.notebook`), which then calls `notebook.answer` with the number. Until a pack gives it, the feature's own
  observer reads untagged answers in groups; once given, the observer works only in groups where the account does not speak (`pipeline.replyKinds`), so no
  message is handled twice and none is lost.
- `openQuestionsFor(threadId, personId)`: the same questions as data.
- `memoryFor({ threadId?, personId?, classId?, audience? })` → `{ entries, text }`; `standingNotesFor` gives only the rules.
  How to behave, never facts to state. Anything that writes to a family passes its `threadId`, or `audience: "family"`.
- `note({ kind, what, instead?, classId?, by?, threadId? })`: repeats are counted on the open entry.

## Hẹn nhắc và lời chưa làm được

- **Hẹn nhắc** (`notebook.remind`, `notebook.reminders`, `notebook.unremind`): nhân viên nhờ "mai 8h sáng nhắc cô gọi phụ huynh bạn Minh". Vinh ghi vào bảng `f_notebook_reminders`, đến giờ nhắn một lần ở đúng chỗ được nhờ (trong nhóm thì gắn thẻ người đó; nhờ trong nhóm có gia đình thì nhắn riêng). Lặp lại được: hằng ngày, thứ 2 đến thứ 6, hằng tuần, hằng tháng. Máy tắt lúc đó thì bật lên Vinh nhắc muộn và nói giờ đã hẹn. Ngày không có giờ là 8h sáng.
- **Lời chưa làm được**: khi một công cụ chưa làm được điều nhân viên nói (lớp chưa có danh sách, tên chưa rõ…), Vinh giữ nguyên lời đó cho lớp trong 60 ngày và có sẵn khi ai nhắc tới lớp. Làm được rồi thì lời đó thôi chờ. Không bao giờ hiện cho gia đình.
