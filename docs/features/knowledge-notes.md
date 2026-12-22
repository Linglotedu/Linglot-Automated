# Ghi nhớ của Vinh / Vinh's notes (knowledge-notes)

## Mục đích

Ban quản lý dặn Vinh một điều để Vinh tự trả lời các lần sau ("ghi nhớ: khối B2 nghỉ Tết từ 25/1 đến 5/2"). Phụ huynh hỏi đúng
điều đó thì Vinh trả lời từ ghi nhớ thay vì chuyển thầy cô. Thầy cô trả lời gia đình qua Vinh xong, Vinh hỏi có lưu câu đó cho lớp không.

English: the management tells Vinh something to answer next time; families asking exactly that are answered from the note.

## Ai dùng

- Ban quản lý (BQL), quản trị viên: ghi nhớ, xem, bỏ.
- Chuyên môn: ghi nhớ điều chuyên môn (luôn chỉ nội bộ), xem.
- Giáo viên, trợ giảng: xem và hỏi điều của lớp mình và điều chung.
- Phụ huynh, học viên: nghe câu trả lời từ ghi nhớ dành cho gia đình, đúng lớp, còn hạn.

## Khi nào chạy

- Khi BQL dặn (ở bất cứ đâu; trong nhóm gia đình thì Vinh trả lời riêng).
- Khi gia đình hỏi một câu chung hoặc câu Vinh định chuyển thầy cô: Vinh xem ghi nhớ trước.
- Khi thầy cô trả lời gia đình bằng mã #H…: Vinh hỏi người đó có lưu không, một lần.

**Vinh hiểu một ghi nhớ thế nào:** phạm vi theo câu (một lớp, một khối, hoặc mọi lớp; nói hai lớp thì hỏi lại); ai được nghe là gia
đình, trừ học phí, hoàn tiền, nhân sự, khiếu nại, câu ghi "nội bộ", hoặc người ghi là chuyên môn; thời hạn là ngày cuối trong câu, không
có thì đến khi bỏ. Khi trả lời gia đình, câu trả lời là chính lời ghi nhớ viết lại và được kiểm tra; có thêm điều gì không có trong ghi
nhớ thì gửi nguyên văn. Không ghi nhớ nào khớp thì chuyển thầy cô như thường.

## Theo quy định nào

Điều 9.3, 12.4. Học phí, hoàn tiền, nhân sự, khiếu nại luôn do người trả lời.

## Lệnh

| Câu nói (tiếng Việt / English) | Ai |
|---|---|
| "ghi nhớ: lớp B2 nghỉ Tết từ 25/1 đến 5/2" / "remember: …" (`knowledge.remember`) | BQL, quản trị viên, chuyên môn |
| "Vinh đang ghi nhớ những gì" / "what do you remember" (`knowledge.list`, chỉ đọc) | BQL, chuyên môn, GV, TA |
| "bỏ ghi nhớ số 3", "quên chuyện nghỉ Tết đi" / "forget note 3" (`knowledge.forget`) | BQL, quản trị viên |
| "lớp B2 nghỉ Tết khi nào?" (`knowledge.ask`, chỉ đọc) | BQL, chuyên môn, GV, TA |
| Đồng ý khi Vinh đề nghị lưu câu trả lời #H… (`knowledge.keep`) | người vừa trả lời |

## Tin nhắn mẫu

`packs/linglot/templates/knowledge-notes/` (riêng cho người hỏi; gia đình theo `language.family`). Ví dụ `saved`: "Em đã ghi nhớ (số 3):
“…” Phạm vi: … Ai được nghe: … Thời hạn: … Muốn bỏ thì nhắn “bỏ ghi nhớ số 3”." / "I will remember this (no. 3): …". Trả lời gia đình
nguyên văn: "Dạ em gửi gia đình thông tin của trung tâm: “Khối B2 nghỉ Tết từ 25/1 đến 5/2” ạ."

## Duyệt

Ghi nhớ và bỏ ghi nhớ làm ngay, Vinh nói lại đã làm gì. Lưu câu trả lời #H… chờ người vừa trả lời đồng ý (mã #A), chỉ hỏi một lần;
dùng 90 ngày, chỉ cho lớp đó.

## Chế độ

Bắt đầu ở "tự động" (`managementOnly`). Ở "nháp": không lưu, không bỏ. Câu trả lời cho gia đình theo chế độ của family-qa và handoff.

## Có thể sai ở đâu

- AI tắt, lỗi: không dùng ghi nhớ, câu hỏi chuyển thầy cô.
- Ghi nhớ về riêng một học viên mà để cho gia đình thì gia đình khác cùng lớp có thể nghe. Đừng ghi nhớ chuyện riêng; dùng
  "nhắn gia đình <tên> lớp <lớp>: …".
- Ghi nhớ hết hạn hoặc đã bỏ không bao giờ dùng lại (vẫn giữ trong dữ liệu).

## Tắt

Đặt chế độ của "knowledge-notes" về "tắt" ở mục Tính năng của Bảng điều khiển. Vinh ngừng trả lời từ ghi nhớ ngay; ghi nhớ đã lưu vẫn còn.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `offerAfterRelay` | true | Sau khi thầy cô trả lời gia đình qua Vinh, hỏi có lưu không |
| `keepDays` | 90 | Câu trả lời lưu như vậy dùng trong số ngày này |
