# Chuyển tin gia đình cho thầy cô / Family messages to the teachers (handoff)

## Mục đích

**Từ 21/12/2026 (BS-1 §2, §5): tin nội bộ đi vào nhóm, không nhắn riêng từng người.** Chuyện học (bài tập, điểm, việc dạy, tiến bộ) vào nhóm giáo viên của lớp "GV <lớp>", gắn thẻ người được hỏi; giáo viên chính và trợ giảng của lớp đều trả lời được. Học phí, đổi lớp, khiếu nại, chuyện riêng vào nhóm điều hành ngay, kèm câu hỏi của gia đình (sự kiện `family.needs-person` của lõi). Lớp chưa có nhóm giáo viên được xác nhận thì nhắn riêng như trước. Gia đình chỉ nhận lời trong nhóm riêng đã bật; câu trả lời của giáo viên cho một tin trong nhóm chính phải được duyệt ở nhóm điều hành. Chỗ nào bên dưới còn ghi "tin nhắn riêng" thì hiểu theo đoạn này.

English: questions go to the class's teacher group (a tag for the person asked) or, for anything that is not teaching, to the control group at once; direct messages only where a class has no confirmed teacher group.

Điều gì Vinh không có dữ liệu để trả lời thì Vinh không đoán: Vinh chuyển cho đúng người, kèm ngữ cảnh, và gửi lại câu trả
lời của người đó cho gia đình, giữ nguyên từng chữ. Tin phụ huynh hỏi mà lâu không ai trả lời cũng được Vinh nhắc thầy cô,
để không tin nào bị bỏ quên (trả lời tin nhắn phụ huynh kịp thời).

## Ai dùng

- **Phụ huynh, học viên** trong nhóm riêng (hoặc nhóm 1-1) đã được xác nhận: báo con nghỉ, báo lý do nộp muộn, xin gia
  hạn, nói con đã nộp mà vẫn bị ghi thiếu hay bài đã chấm gửi về có câu chấm sai (tính năng "grading" gửi giáo viên
  trang bài đó), hỏi điều Vinh không có dữ liệu (dạy bù, đổi lịch, nhận xét…). Vinh trả lời một
  câu; không bao giờ tự cho phép, gia hạn hay hứa.
- **TA, GV của lớp** (và chuyên môn, ban quản lý khi câu hỏi thuộc việc của họ): nhận tin nhắn riêng có mã `#H…`, trả lời
  bằng "`#H3 <câu trả lời>`"; nhắn lời của mình cho gia đình một học viên; xem tin nào đang chờ.
- **Ban quản lý (BQL)**: được hỏi khi người được hỏi đầu tiên chưa trả lời sau 2 giờ làm việc; đọc số tin chờ quá lâu
  trong tin buổi sáng; nhận cảnh báo khi người lạ nhắn riêng (khi bật).

## Khi nào chạy

- Khi gia đình nói trong nhóm của mình (công cụ `family.notice`, AI nhanh chọn từ câu nói tự nhiên).
- Mỗi phút (việc `tick`): tin hỏi của gia đình trong nhóm riêng, nhóm 1-1 hoặc nhóm lớp đã được xác nhận mà
  `watchAfterMinutes` (120) phút làm việc chưa có ai trả lời (nhân viên, người dùng tài khoản, hay Vinh) thì được chuyển cho
  TA, GV của lớp, kèm câu chờ trong nhóm riêng (nhóm lớp thì không nói gì). Câu hỏi đã chuyển mà thêm `escalateAfterMinutes`
  (120) phút làm việc chưa ai trả lời thì Vinh hỏi ban quản lý, một lần. Giờ làm việc là giờ của GV lớp (mặc định
  06:00–23:30); ngoài giờ đó không có gì được chuyển.
- Câu hỏi đã chuyển (#H3) mà sau đó nhân viên hoặc người dùng tài khoản gõ trả lời ngay trong nhóm của gia đình (không qua
  mã) thì câu hỏi được coi là đã trả lời: ban quản lý không bị hỏi "chưa có ai trả lời", và ai gõ "#H3 …" sau đó cũng không
  được chuyển thêm lời cho gia đình. Vinh báo người đó: "#H3 đã có người trả lời trực tiếp trong … lúc …, nên em không gửi
  thêm lời này cho gia đình." / "#H3 was already answered directly in … at …, so I did not send these words to the
  family." kèm cách nhắn thêm ("nhắn gia đình …"). Tin Vinh tự gửi (câu chờ, nhắc bài) không tính là trả lời. Ở nhóm lớp,
  bất kỳ tin nào của nhân viên sau câu hỏi đều được tính là trả lời, như khi theo dõi tin chờ.
- Chỉ tin **hỏi** mới được theo dõi (có dấu hỏi, "không ạ", "khi nào", "cho em hỏi", "nhờ cô"…); "dạ em cảm ơn", "ok ạ",
  ảnh bài nộp thì không. Vinh chỉ ghi lúc tin đến và người gửi, không lưu nội dung tin; khi chuyển, nội dung lấy từ kho tin
  nếu quy định đồng ý cho lưu (`archive.familyText`), nếu không thì thầy cô xem trong nhóm.

## Theo quy định nào

- Điều 3.3, Điều 9.3: trả lời tin nhắn phụ huynh kịp thời.
- Điều 12.4: vấn đề vượt thẩm quyền chuyển GV/BQL.
- Kịch bản `docs/design/2026-12-20-vinh-scenarios.md` §1 (dòng báo nghỉ, xin gia hạn, nói đã nộp, học phí, đổi lớp), §7
  (người lạ), §8.A, §8.E; thiết kế `docs/archive/2026-12-18-feature-architecture.md` §4.6–§4.7.

## Lệnh

| Công cụ | Ví dụ | Ai, ở đâu |
|---|---|---|
| `family.notice` | "Tối nay cháu ốm, xin nghỉ buổi học ạ." / "Cháu đi thi nên tuần này nộp muộn được không ạ?" / "Thứ 6 này cô có dạy bù không ạ?" | Gia đình, trong nhóm riêng hoặc 1-1 đã xác nhận (câu nói tự nhiên, không có lệnh gõ) |
| `handoff.answer` | "`#H3 Có, thứ 6 lớp học bù lúc 20h`" / "`answer #H3 Yes, Friday 20:00`" | Người được hỏi khi vẫn còn là GV, TA hay nhân viên của lớp, và ban quản lý của trung tâm, trong tin nhắn riêng với Vinh. Gõ đúng mã thì gửi ngay; viết tự do thì Vinh đọc lại và chờ "đúng". Lớp đổi GV hay TA thì các câu hỏi còn mở của lớp được hỏi lại người mới (người cũ không trả lời được nữa) |
| `family.relay` | "nhắn gia đình Phạm Minh Hiền lớp B2.2: tuần này con làm bài rất tốt" / "tell the family of Phạm Minh Hiền in B2.2: great work this week" | GV, TA của lớp, BQL; ở nhóm nhân viên hoặc phòng điều khiển (tin riêng thì Vinh mời mang ra nhóm chung). Tên phải khớp danh sách lớp; không chắc thì Vinh hỏi lại, không gửi |
| `watch.unanswered` | "tin phụ huynh nào chưa được trả lời" / "B2.2 có tin nào chưa trả lời" / "unanswered messages" | Nhân viên; GV, TA chỉ thấy lớp của mình. Chỉ để xem, được đoán khi gõ sai |

Những điều Vinh **không** làm: cho phép nghỉ, gia hạn, tính đúng hạn (GV làm bằng `submission.mark`, `submission.extend`);
nói học phí; sửa lời thầy cô (chỉ thêm câu mở đầu); gửi vào nhóm gia đình khi công tắc trả lời gia đình đang tắt.

## Tin nhắn mẫu

Thư mục `packs/linglot/templates/handoff/`. Gia đình đọc theo `language.family` (mặc định tiếng Việt), nhân viên theo
`language.staff`.

Cho gia đình (trong nhóm riêng):
- `holding`: "Dạ em đã hỏi thầy cô phụ trách, có câu trả lời em báo lại gia đình ngay ạ." / "I have asked the teacher in
  charge and will let you know as soon as I hear back."
- `noticed-absence`: "Dạ em đã báo thầy cô của lớp rồi ạ." / "I have let the class's teachers know."
- `noticed-excuse`: "Dạ em đã ghi lại và báo thầy cô của lớp rồi ạ." / "I have noted it and let the class's teachers know."
- `noticed-sick` (con ốm): "Dạ em báo thầy cô của lớp rồi ạ. Hiền nghỉ ngơi cho nhanh khỏe nhé, bài tập để khi nào khỏe hẳn rồi làm
  tiếp." / "I have told the class's teachers. Get well soon, Hiền. The homework can wait until you feel better."
- `noticed-extension`: "Dạ em chuyển thầy cô của lớp, thầy cô sẽ trả lời gia đình ạ." / "I have passed this to the class's
  teacher, who will reply to you."
- `noticed-dispute`: "Dạ em nhờ thầy cô của lớp kiểm tra lại ngay và sẽ báo lại gia đình ạ." / "I have asked the class's
  teacher to check again right away and will get back to you."
- `relay`: "Dạ thầy cô lớp B2.2 nhắn gia đình: “Có, thứ 6 20h.”" / "The teacher of B2.2 says: “Có, thứ 6 20h.”" (ban quản lý
  trả lời thì "cô phụ trách" / "The person in charge"). Lời thầy cô giữ nguyên từng chữ. Trong giờ im lặng (mặc định 23:30–06:00) tin chờ đến hết giờ im lặng.

Cho thầy cô (tin nhắn riêng):
- `ask`: "Câu hỏi của gia đình trong nhóm riêng của Phạm Minh Hiền (lớp B2.2), lúc 19:40 22/12: “…” Các tin trước đó: … Thầy cô
  trả lời bằng một tin bắt đầu bằng #H3, ví dụ “#H3 Có, thứ 6 lớp học bù lúc 20h”. Em gửi nguyên văn lời thầy cô vào nhóm
  của gia đình." (tiếng Anh tương ứng).
- `escalate` (cho ban quản lý): "Chưa có ai trả lời #H3 (2 người đã được hỏi), nên em hỏi thầy cô." rồi như `ask`.
- `notice` (báo nghỉ, báo lý do): "Gia đình báo nghỉ học trong nhóm riêng của … lúc …: “…”"; bạn ốm thì thêm "Em thôi nhắc bài bạn
  ấy. Khi bạn đi học lại, thầy cô nhắn “Phạm Minh Hiền lớp B2.2 đi học lại rồi” để em nhắc tiếp nhé."
- `relayed`: "Dạ em đã gửi lời thầy cô vào nhóm riêng của … (sau giờ im lặng, tin đi lúc 06:00 23/12)."
- `relay-voiceless`: "Em chưa được nhắn trong … (công tắc trả lời gia đình đang tắt), nên chưa gửi gì. Thầy cô nhắn trực
  tiếp cho gia đình giúp em nhé."
- `unanswered`, `unanswered-none`: danh sách tin đang chờ / "Hiện không có tin nào của gia đình đang chờ trả lời."

Người lạ nhắn riêng: xem thao tác `outsider.passOn` của [phòng điều khiển](control-room.md).

Tin buổi sáng (phòng điều khiển) có thêm mục "Tin phụ huynh chờ quá lâu hôm qua: - B2.2: 2 tin phụ huynh chưa được trả lời
kịp (GV Cô Lan)" / "Parent messages that waited too long yesterday".

## Duyệt

Không có mã duyệt. Lời thầy cô gõ kèm mã `#H…` là xác nhận của chính người đó. `family.relay` gõ đúng mẫu thì gửi ngay; viết
tự do thì Vinh đọc lại và chờ "đúng". Ở chế độ "cần duyệt", `family.relay` chờ ban quản lý duyệt.

## Chế độ

- **Nháp** (mặc định): mọi tin (câu trả lời cho gia đình, tin nhắn riêng cho thầy cô, câu chờ, câu gửi lại) là bản nháp.
  Thông báo của gia đình vẫn được ghi lại, nhưng không tạm dừng nhắc bài (bản nháp không được thay đổi việc của tính năng
  khác).
- **Cần duyệt**: `family.relay` chờ duyệt; phần còn lại như tự động.
- **Tự động**: như mô tả.
- **Tắt**: Vinh không nhận thông báo của gia đình, không theo dõi tin chưa trả lời.

## Có thể sai ở đâu

- **Lớp chưa có TA, GV**: câu hỏi đi thẳng tới ban quản lý; không có cả ban quản lý thì một cảnh báo.
- **Lớp chưa có chuyên môn**: câu hỏi về dạy học, tiến bộ đi tới GV và ban quản lý (thay chuyên môn, F-3).
- **Thầy cô trả lời trong nhóm thay vì gõ `#H…`**: tin của thầy cô trong nhóm đó đóng việc theo dõi; câu hỏi đã chuyển vẫn
  hiện trong `watch.unanswered` cho đến khi có người gõ `#H…`.
- **Gõ sai mã, hoặc người không được hỏi trả lời**: Vinh nói rõ và không gửi gì.
- **Công tắc trả lời gia đình tắt**: câu trả lời không được gửi; người trả lời được báo để nhắn trực tiếp.
- **Ở nhóm riêng, các công cụ của "Trả lời gia đình" đã trả lời sau 5 phút**: tin đó không bị chuyển (Vinh đã trả lời).
  Ở nhóm lớp, câu không gắn thẻ không được trả lời tự động, nên hết 2 giờ là được chuyển cho thầy cô.
- **Kho tin không lưu nội dung** (chưa có đồng ý): thầy cô chỉ nhận "Nội dung tin không được lưu; xem trong nhóm".

## Tắt

Đặt chế độ của "handoff" về "tắt" ở mục Tính năng của Bảng điều khiển. Gia đình báo nghỉ, xin gia hạn thì Vinh im lặng;
tin chờ lâu không được nhắc. Câu chờ của lõi cho học phí, khiếu nại và cảnh báo vẫn như cũ.

## Cài đặt

Phạm vi `handoff` (mặc định trong `packs/linglot/config/defaults.yaml`; sửa ở Bảng điều khiển, mục Cài đặt, "Sửa cài đặt";
có thể khác cho từng lớp):

- `watchAfterMinutes` (120): số phút làm việc chờ trước khi chuyển tin phụ huynh chưa ai trả lời cho TA, GV.
- `escalateAfterMinutes` (120): số phút làm việc chờ câu trả lời trước khi hỏi ban quản lý.
- `contextMessages` (10): số tin trước đó gửi kèm cho thầy cô (chỉ những tin kho tin được lưu).

Câu chờ có được nói hay không theo `qa.holdingLine` của lõi; giờ im lặng theo `outbox.quietStart`, `outbox.quietEnd`.

## Nhân viên báo một bạn nghỉ

"Bạn An lớp chị ốm nghỉ tối nay" (`student.absent`, giáo viên, trợ giảng của lớp và ban quản lý): Vinh ghi ngay là nghỉ có phép cho buổi hôm đó; bạn ốm thì thôi nhắc bài đến khi có người báo đi học lại. Không gửi gì cho gia đình.
