# Chấm bài workbook / Workbook grading (grading)

## Mục đích

Vinh chấm bài Workbook học sinh gửi, theo đáp án thầy cô đã đưa ([answer-keys](answer-keys.md)). 30 phút sau khi em gửi xong, ảnh bài
đã chấm bút đỏ vào **nhóm giáo viên** của lớp kèm một câu, và điểm được ghi. Thầy cô xem rồi chuyển cho em. Vinh không bao giờ tự gửi bài
đã chấm vào nhóm riêng hay nhóm chính.

## Ai dùng

- Học sinh, phụ huynh: gửi ảnh hoặc PDF vào nhóm riêng; được hỏi lại chỗ không đọc được; nghe điểm sau khi thầy cô đã chuyển bài.
- Giáo viên, trợ giảng của lớp: nhận bài đã chấm, sửa bằng lời, chuyển cho em.
- Ban quản lý, chuyên môn: hỏi chấm đến đâu, chính xác bao nhiêu.

## Khi nào chạy

**Đồng hồ 30 phút** (`sendAfterMin`), tính lại từ việc sau cùng: ảnh cuối em gửi (ảnh thêm cho cùng bài thì gộp, chấm lại cả bài), đáp án
được lưu hoặc sửa, hoặc em trả lời câu Vinh hỏi.

**Chỗ không đọc được.** Vinh không đoán: hỏi em đúng câu đó trong nhóm riêng (tối đa 3 câu một bài) hoặc nhờ chụp lại. Sau 12 giờ
(`childAnswerHours`) chưa trả lời thì bài vẫn đi, câu đó để dấu **?** và không tính điểm. Em trả lời muộn (sau khi bài đã vào nhóm giáo
viên) thì Vinh báo thầy cô kèm lời của em để thầy cô quyết.

**Chuyển cho em.** Thầy cô gửi ảnh vào nhóm riêng của em sau khi bài đã chấm thì AI nhìn xem ảnh là bài nào: bài đó coi
là đã chuyển, bài khác vẫn chờ, ảnh không liên quan thì không tính. Sau 2 giờ
(`returnReminderAfterMin`) chưa thấy, Vinh nhắc một tin cho cả lớp, mỗi em nêu một lần (không nhắc 22:30–7:00); sau đó
[teacher-watch](teacher-watch.md) theo dõi tiếp.

**Chấm những gì.** Chỉ các trang, bài được giao (kế hoạch tuần, không có thì báo cáo buổi học hoặc lời thầy cô trong nhóm chính). Bài nộp
sau khi tuần chốt (20:00 Chủ nhật) không chấm, trừ khi thầy cô tính. Em để trống cả một bài mà không ai ghi có giao: hỏi thầy cô. Đáp án
được sửa thì bài chưa chuyển được chấm lại; bài thầy cô đã sửa tay hoặc đã chuyển thì giữ nguyên.

**Cách chấm.** AI chỉ đọc chữ; điểm do máy tính, thang 10, chia đều theo số câu, làm tròn 0,1. Câu trống 0 điểm, câu dấu ? không tính.
Đúng chính tả tuyệt đối (`strictSpelling`), trừ cách viết đáp án cho phép. **Câu mở**: câu khác mẫu được AI đọc xem đúng nghĩa, đúng ngữ
pháp không; không chắc thì để dấu ?. Không chấm bài viết và bài tóm tắt.

**Ảnh đã chấm**, màu đỏ, chữ viết tay: tên em góc trên trái, điểm góc trên phải, câu đúng có dấu tích, câu sai bị gạch và ghi đáp án ở chỗ
trống gần nhất, nhận xét một, hai câu ở trang đầu. Nhận xét xưng "thầy", gọi "em" (`commentVoice`), chỉ nhắc câu sai có thật, không khen
chê con người; sai thì dùng câu mẫu.

**Không có đáp án.** Vinh hỏi nhóm giáo viên trước; thầy cô nói là không có thì Vinh tự giải từ phần in của trang (không bao giờ từ chữ học
sinh viết) rồi chấm, nói rõ với thầy cô là đáp án tự giải và lần đầu gửi kèm đáp án đó. Câu không chắc hoặc trang thiếu đoạn văn, bài nghe,
hình: để dấu ? và nói thiếu gì. Thầy cô sửa thì đáp án tự giải sửa theo; đáp án thật gửi sau thì thay bản tự giải.

**Chấm ngay trong chat** (`grading.here`). Nhân viên hoặc ban quản lý gửi ảnh, PDF (hoặc trả lời vào tin có bài) rồi nói "chấm bài này":
Vinh chấm ngay (tối đa 10 trang) theo đáp án đã lưu nếu nhận ra đúng trang, không có thì tự giải, và gửi ảnh có bút đỏ về **ngay chỗ đó**.
Chỉ là chấm giúp: không ghi điểm, chạy cả khi ở nháp; đáp án giải ở đây không dùng chấm bài nộp. Phụ huynh, học sinh không dùng được.
Nhân viên bảo chấm bài một bạn đã nộp ("bài của Minh em tự chấm đi"): Vinh đọc lại nhóm riêng của bạn trên Zalo (hai tuần gần
đây), xem trang đầu từng bài rồi chọn đúng bài được nhắc tới ("workbook", "bài hôm qua"), chấm rồi gửi vào nhóm đó, kể cả lớp chưa có sách hay đáp án.
Trung tâm có giữ sách thì Vinh tìm đúng trang của bài (theo số trang, hoặc theo lời đề khi ảnh không có số trang) và chấm theo đáp án in
trong sách; câu nào sách không có đáp án thì mới tự giải, và nói rõ. Đáp án in trong sách không bị xét lại.
Bài chỉ có câu trả lời mà không có đề thì Vinh tự mở trang sách đang giữ ([answer-keys](answer-keys.md), "Giữ sách"): trang theo số ghi trên bài,
lời người nhờ, hoặc trang vừa giao, và chỉ dùng trang thật sự khớp. Không có sách hay không rõ trang thì không gửi gì cho gia đình mà hỏi số trang
hoặc xin ảnh đề. Không lấy được bài thì nói rõ, không hứa.

## Theo quy định nào

BS-1 (mục Workbook). Điều 11.3 và 14.3.

## Lệnh

Trong nhóm giáo viên: trả lời vào ảnh bài hoặc gọi Vinh. Lời thầy cô là quyết định: Vinh sửa ngay, gửi ảnh mới và chờ thầy cô chuyển lại.

**Nhờ chấm từ nhóm giáo viên.** Ai ở trong nhóm giáo viên của lớp cũng nhờ được (“Vinh chấm bài của Minh”), không cần nói tên lớp. Bài
thiếu đề hay đáp án mà người nhờ ở nơi khác thì Vinh hỏi trong nhóm giáo viên của lớp, mỗi bài một lần (`here-ask`).

| Việc | Ví dụ (tiếng Việt / English) | Ai |
|---|---|---|
| Sửa câu, cho điểm (`grading.correct`) | "câu 3 đúng, câu 5 sai, đáp án là went"; "An 8,5"; "bài 3 không giao" / "item 3 right; give An 8.5" | GV, TA, BQL |
| Thay nhận xét (`grading.comment`) | "nhận xét của Minh: chữ đẹp hơn rồi, cố lên" / "comment for Minh: …" | như trên |
| Tự chấm tay (`grading.hold`) | "bài Minh để chị chấm tay" / "hold Minh's work" | như trên |
| Chấm lại (`grading.regrade`) | "chấm lại bài của Hà" / "regrade Ha" | như trên |
| Chấm trong chat (`grading.here`) | "chấm bài này rồi trả ảnh về đây", "giải giúp cô bài này" / "mark this and send it back here" | nhân viên, BQL |
| Gửi bài vừa chấm về nhà (`grading.sendMarked`) | "gửi vào nhóm phụ huynh bạn Minh nhé" / "send it to Minh's parents' group" | BQL, GV, TA |
| Xem bài, chấm đến đâu (`grading.show`, `grading.status`) | "cho chị xem bài của Hà", "B2.2 chấm xong chưa?" / "grading status B2.2" | như trên, chuyên môn |
| Độ chính xác (`grading.accuracy`) | "chấm bài có chính xác không?" / "grading accuracy" | BQL, chuyên môn |
| Gia đình hỏi bài của con (`grading.mine`) | "Bài workbook tuần này em được mấy điểm?" | nhóm riêng; nói từng bài gần đây đang ở đâu, chỉ bài thầy cô đã gửi về mới có điểm |

## Tin nhắn mẫu

`packs/linglot/templates/grading/vi/` và `en/` (`language.staff`, `language.family`). Bài đã chấm (`marked`, nhóm giáo viên, kèm ảnh):
"Bài Workbook của Đỗ Đức Minh em chấm xong rồi ạ, 8,5 điểm. … Thầy cô xem lại rồi chuyển vào nhóm riêng của Minh giúp em nhé." / "Đỗ Đức
Minh's Workbook is marked: 8.5. …". Các mẫu khác: `marked-again`, `return-reminder`, `ask-item`, `page-problem`, `dispute`, `mine-*`.

## Duyệt

Không có. Thầy cô xem bài trước khi chuyển cho em: đó là lần kiểm tra của người.

## Độ chính xác

Không có ngưỡng giữ bài lại. Vinh đo và báo (`grading.accuracy`, tin buổi sáng thứ 2) thầy cô giữ nguyên bao nhiêu phần trăm số câu trong
4 tuần, và kết quả bộ chấm thử nếu đã chạy.

Bộ chấm thử chạy trên máy PC, tốn phí AI, dữ liệu không bao giờ vào kho mã: `node apps/bot/dist/main.js grading-eval --folder <thư mục>`.
Mỗi trang một thư mục: một ảnh **sạch, chưa có bút đỏ** (hoặc PDF, trang đầu) và `truth.json` ghi cách thầy cô đã chấm:

```json
{
  "level": "B2",
  "page": 24,
  "items": [
    { "exercise": "1", "item": "1", "answers": ["went"], "verdict": "right" },
    { "exercise": "2", "item": "1", "answers": ["I like tea."], "verdict": "right", "open": true },
    { "exercise": "2", "item": "2", "answers": ["saw"], "verdict": "excluded" }
  ]
}
```

`verdict`: `right`, `wrong` hoặc `excluded` (không tính); `open`: câu mở. Kết quả in ra, ví dụ
`B2: 32 trang / pages; câu khớp / items agreed 315/320 (98.4 %)`.

## Chế độ

Bắt đầu ở "nháp": chấm như thật, tin cho thầy cô và câu hỏi cho em là bản nháp, không ghi điểm; bài chấm lúc này không gửi lại khi bật.
Nên bật cùng answer-keys, submissions và teacher-watch.

## Có thể sai ở đâu

- **Hết ngân sách AI cho chấm bài** (`ai.featureMonthlyUsd.grading`): bài chờ, ban quản lý được báo mỗi ngày một lần.
- **AI lỗi, không gửi được ảnh**: thử lại sau 2, 4, 8… phút, 8 lần thì thôi và báo ban quản lý.
- **Lớp chưa có nhóm giáo viên**: gửi riêng giáo viên chính; không có ai thì báo nhóm điều hành.
- **Trang không nhận ra, tên trùng**: hỏi lại, không cho điểm bừa.
- **AI lỗi lúc thầy cô gửi ảnh vào nhóm riêng**: ảnh nào cũng coi là đã chuyển mọi bài đang chờ của em.
- Tệp trên 15 MB, loại lạ, PDF quá 10 trang: nói với em phần nào chưa đọc.

## Tắt

Đặt chế độ của "grading" về "tắt" ở mục Tính năng của Bảng điều khiển. Bài gửi trong lúc tắt không được chấm sau này; teacher-watch lại
tính Workbook là bài thầy cô phải chấm.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `sendAfterMin` | 30 | Phút sau việc cuối thì gửi thầy cô |
| `returnReminderAfterMin` | 120 | Phút chưa chuyển bài thì nhắc |
| `childAnswerHours` | 12 | Giờ chờ em trả lời |
| `unsureBelow` | 0.8 | Đọc chắc dưới mức này thì hỏi em |
| `strictSpelling` | true | Đúng chính tả tuyệt đối |
| `commentVoice` | persona | Nhận xét giọng Vinh ("thầy") hay giáo viên (`teacher`) |
| `maxPdfPages` | 10 | Số trang tối đa của một PDF |
