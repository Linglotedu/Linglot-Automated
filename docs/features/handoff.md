# Chuyển tin gia đình cho thầy cô / Family messages to the teachers (handoff)

## Mục đích

Điều gì Vinh không có dữ liệu để trả lời thì Vinh không đoán: Vinh chuyển cho đúng người, kèm ngữ cảnh, rồi gửi lại câu trả lời của
người đó cho gia đình, giữ nguyên từng chữ. Tin phụ huynh lâu không ai trả lời cũng được chuyển, để không tin nào bị bỏ quên.

Chuyện học (bài tập, điểm, việc dạy, tiến bộ) vào nhóm giáo viên của lớp "GV <lớp>", gắn thẻ người được hỏi; giáo viên chính và trợ
giảng đều trả lời được. Học phí, đổi lớp, khiếu nại, chuyện riêng vào nhóm điều hành ngay. Lớp chưa có nhóm giáo viên được xác nhận thì
nhắn riêng thầy cô. Gia đình chỉ nhận lời trong nhóm riêng đã bật (BS-1 §2, §5).

English: questions go to the class's teacher group (tagging the person asked) or, for anything that is not teaching, to the control
group at once; direct messages only where a class has no confirmed teacher group. Answers are relayed to the family word for word.

## Ai dùng

- **Phụ huynh, học viên** trong nhóm riêng: báo con nghỉ, báo lý do nộp muộn, xin gia hạn, nói con đã nộp mà vẫn bị ghi thiếu, hỏi
  điều Vinh không có dữ liệu. Nộp muộn vì lý do chính đáng (thi, việc gia đình) thì trung tâm cho phép sẵn: Vinh chỉ thả 👍, báo
  GV, TA một lần, không hỏi ai, và 19:30 tối thứ 7 mới nhắc bài. Chỉ hứa sẽ nộp thì thả 👍, không báo ai. Ngoài ra Vinh không tự cho phép hay hứa.
- **GV, TA của lớp** (và chuyên môn, ban quản lý khi câu hỏi thuộc việc của họ): nhận câu hỏi, trả lời thẳng tin đó (không cần gõ mã); nhắn lời của mình
  cho gia đình một học viên; xem tin nào đang chờ; báo một bạn nghỉ.
- **Ban quản lý**: được hỏi khi chưa ai trả lời; đọc số tin chờ quá lâu trong tin buổi sáng.

## Khi nào chạy

- 15 phút trước mỗi buổi học: nhóm giáo viên của lớp đọc lại các bạn đã xin nghỉ buổi đó, nguyên văn lời gia đình; không có ai thì
  không nhắn.
- Khi gia đình nói trong nhóm của mình (`family.notice`; Vinh hiểu ý câu nói tự nhiên). Báo nghỉ, báo lý do thì tạm dừng nhắc bài cho
  con 48 giờ; con ốm thì thôi nhắc đến khi thầy cô báo đi học lại.
- Mỗi phút: câu hỏi của gia đình mà `watchAfterMinutes` (120) phút làm việc chưa ai trả lời (nhân viên, người dùng tài khoản hay Vinh)
  thì được chuyển cho thầy cô của lớp, kèm câu chờ cho gia đình. Thêm `escalateAfterMinutes` (120) phút chưa ai trả lời thì hỏi ban quản
  lý, một lần. Giờ làm việc là giờ của GV lớp (mặc định 06:00–23:30). Chỉ tin có dạng câu hỏi mới được theo dõi; lời cảm ơn hay ảnh bài nộp thì không.
- Câu hỏi đã chuyển mà có người trả lời thẳng trong nhóm của gia đình thì coi là đã trả lời: ban quản lý không bị hỏi, và "#H3 …" gõ sau
  đó không được gửi thêm (Vinh báo người gõ).

## Theo quy định nào

Điều 3.3, 9.3 (trả lời tin phụ huynh kịp thời); Điều 12.4 (vượt thẩm quyền chuyển GV/BQL); BS-1 §2, §5.

## Lệnh

| Công cụ | Ví dụ | Ai |
|---|---|---|
| `family.notice` | "Tối nay cháu ốm, xin nghỉ buổi học ạ." / "Thứ 6 này cô có dạy bù không ạ?" | Gia đình, nói tự nhiên |
| `handoff.answer` | trả lời ngay dưới tin Vinh chuyển: "Có, thứ 6 lớp học bù lúc 20h" / "Yes, Friday 20:00" | Người được hỏi (GV, TA, nhân viên của lớp) và ban quản lý. Vinh nhận ra câu hỏi theo tên học viên trong tin; mã `#H…` cũ vẫn dùng được |
| `family.relay` | "nhắn gia đình Phạm Minh Hiền lớp B2.2: tuần này con làm bài rất tốt" / "tell the family of … in B2.2: …" | GV, TA của lớp, BQL. Tên phải khớp danh sách lớp; không chắc thì hỏi lại |
| `watch.unanswered` | "tin phụ huynh nào chưa được trả lời" / "unanswered messages" | Nhân viên; GV, TA chỉ thấy lớp mình. Chỉ đọc |
| `student.absent` | "Bạn An lớp chị ốm nghỉ tối nay" | GV, TA của lớp, BQL. Ghi nghỉ có phép; không gửi gì cho gia đình |

Vinh **không**: cho phép nghỉ, gia hạn, tính đúng hạn (GV làm bằng `submission.mark`, `submission.extend`); nói học phí; sửa lời thầy cô.

## Tin nhắn mẫu

`packs/linglot/templates/handoff/` (gia đình: `language.family`; thầy cô: `language.staff`).

- Cho gia đình: `holding` ("Dạ thầy đã hỏi thầy cô phụ trách, có câu trả lời thầy báo lại gia đình ngay ạ." / "I have asked the teacher in
  charge and will let you know as soon as I hear back."), `noticed-*` (đã báo thầy cô), `relay` ("Dạ thầy cô lớp B2.2 nhắn gia đình:
  “…”" / "The teacher of B2.2 says: “…”"; trong giờ im lặng thì chờ hết giờ).
- Cho thầy cô: `ask` (câu hỏi, các tin trước đó, trả lời thẳng tin đó), `escalate` (cho ban quản lý), `notice`, `relayed`,
  `relay-voiceless`, `unanswered`.

## Duyệt

Không có mã duyệt: lời thầy cô kèm mã `#H…` là xác nhận của chính người đó. Ở "cần duyệt", `family.relay` chờ ban quản lý.

## Chế độ

Bắt đầu ở "nháp": mọi tin là bản nháp; thông báo của gia đình vẫn được ghi nhưng không tạm dừng nhắc bài. "Tự động": như mô tả.

## Có thể sai ở đâu

- **Lớp chưa có GV, TA:** câu hỏi đi thẳng tới ban quản lý; không có ban quản lý thì một cảnh báo.
- **Gõ sai mã, hoặc người không được hỏi trả lời:** Vinh nói rõ, không gửi gì.
- **Nhà đã bị tắt nhắn:** câu trả lời không được gửi; người trả lời được báo để nhắn trực tiếp.
- **Kho tin không lưu nội dung tin gia đình** (`archive.familyText` tắt): thầy cô xem tin trong nhóm.

## Tắt

Đặt chế độ của "handoff" về "tắt" ở mục Tính năng của Bảng điều khiển. Vinh không nhận thông báo của gia đình, không theo dõi tin chưa
trả lời. Câu chờ của lõi cho học phí, khiếu nại và cảnh báo vẫn như cũ.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `watchAfterMinutes` | 120 | Phút làm việc chưa ai trả lời thì chuyển cho thầy cô |
| `escalateAfterMinutes` | 120 | Phút làm việc chưa có câu trả lời thì hỏi ban quản lý |
| `contextMessages` | 10 | Số tin trước đó gửi kèm |

Câu chờ theo `qa.holdingLine` của lõi; giờ im lặng (mặc định không có) theo `outbox.quietStart`, `outbox.quietEnd`.
