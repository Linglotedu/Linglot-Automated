# Chấm bài workbook / Workbook grading (grading)

## Mục đích

Vinh chấm bài Workbook học sinh gửi, theo đáp án thầy cô đã đưa (tính năng [answer-keys](answer-keys.md)). 30 phút sau khi em gửi
xong, ảnh bài đã chấm bút đỏ vào **nhóm giáo viên** của lớp kèm một câu, và điểm được ghi. Thầy cô xem rồi chuyển cho em. Vinh không
bao giờ tự gửi bài đã chấm vào nhóm riêng hay nhóm chính.

## Ai dùng

- Học sinh, phụ huynh: gửi ảnh hoặc PDF vào nhóm riêng. Được hỏi lại khi có chỗ không đọc được. Nghe điểm sau khi thầy cô đã chuyển bài.
- Giáo viên, trợ giảng của lớp: nhận bài đã chấm, sửa bằng lời, chuyển cho em. Lớp có trợ giảng là người cũng được chấm.
- Ban quản lý, chuyên môn: hỏi chấm đến đâu, chính xác bao nhiêu.

## Khi nào chạy

**Đồng hồ 30 phút** (`sendAfterMin`). Mỗi bài có một đồng hồ, tính lại từ việc xảy ra sau cùng trong ba việc:

1. ảnh cuối em gửi (gửi thêm ảnh cho cùng bài tập trước khi bài vào nhóm giáo viên thì gộp làm một bài, chấm lại cả bài; ảnh chụp lại thay ảnh cũ của trang đó);
2. đáp án của trang được lưu hoặc được sửa;
3. câu trả lời của em cho chỗ Vinh hỏi lại.

**Chỗ không đọc được.** Vinh không đoán. Chữ viết không rõ thì hỏi em đúng câu đó trong nhóm riêng (nhiều nhất 3 câu, một tin cho mỗi
bài). Em trả lời thì câu đó được chấm bằng máy theo đáp án, và thầy cô được kể em đã nói gì. Ảnh mờ thì nhờ em chụp lại. Sau 12 giờ
(`childAnswerHours`) em chưa trả lời, bài vẫn đi, câu đó để dấu **?** và không tính điểm. Nhóm riêng chưa được bật thì không hỏi, để
dấu ? luôn.

**Em trả lời hoặc gửi thêm ảnh muộn.** Câu hỏi đóng khi hết 12 giờ hoặc khi bài vào nhóm giáo viên. Từ lúc đó, và cả khi thầy cô đã sửa
điểm, nhận xét hay một câu, Vinh giữ nguyên bài đã chấm và báo nhóm giáo viên một lần, kèm nguyên lời của em, để thầy cô quyết. Trả lời tin
đó "chấm lại bài này" thì Vinh chấm cả ảnh mới.

**Chuyển cho em.** Sau khi bài vào nhóm giáo viên, thấy thầy cô gửi một ảnh bất kỳ vào nhóm riêng của em thì coi là đã chuyển (Zalo
không cho biết ảnh nào là ảnh chuyển tiếp). Sau 2 giờ (`returnReminderAfterMin`) chưa thấy, Vinh nhắc một tin cho cả lớp, nêu tên mọi
em chưa được trả; mỗi em chỉ nêu một lần. Từ đó [teacher-watch](teacher-watch.md) theo dõi tiếp như mọi việc nhờ thầy cô. Từ 22:30 đến
7:00 không nhắc. Em chưa có nhóm riêng đã xác nhận thì không nhắc, vì Vinh không thấy được.

**Chấm những gì**

- Chỉ các trang và bài được giao: lấy từ kế hoạch tuần ("Workbook trang 24 bài 1, 3"), không có thì từ báo cáo của buổi học đó.
- Kế hoạch chỉ ghi "Workbook": chấm trang em gửi nếu đã có đáp án, theo các bài thầy cô nhắn trong nhóm chính 8 ngày qua; chưa có thì hỏi đáp
  án của số trang in trên ảnh.
- Bài nộp sau khi tuần đã chốt (20:00 Chủ nhật) không chấm, trừ khi thầy cô tính bài đó.
- Không ai ghi bài nào mà em để trống cả một bài: chưa tính bài đó, hỏi thầy cô có giao không.
- Đáp án được sửa thì bài chưa chuyển cho em được chấm lại, gửi lại nếu điểm hoặc dấu chấm thay đổi. Bài thầy cô đã sửa tay hoặc đã
  chuyển thì giữ nguyên.

**Cách chấm**

- AI chỉ đọc chữ. Điểm do máy tính: thang 10, chia đều theo số câu, làm tròn 0,1. Câu bỏ trống 0 điểm. Câu còn dấu ? không tính.
- Đúng chính tả tuyệt đối (`strictSpelling`), trừ các cách viết đáp án đã cho phép.
- **Câu mở** (đáp án chỉ là mẫu): câu trả lời khác mẫu thì AI đọc xem đúng nghĩa, đúng ngữ pháp không (`open-judge.v1.md`), chỉ nói đúng,
  sai hay không chắc; không chắc thì để dấu ? cho thầy cô. Điểm vẫn do máy đếm.
- Vinh không chấm bài viết và bài tóm tắt.
- Chi phí: một lần gọi AI để giải cho mỗi trang sách (mọi bạn dùng chung), một lần đọc cho mỗi ảnh. Chấm trong chat: một lần đọc cho 5
  trang, một lần giải cho cả bài; gửi lại đúng bài đó thì không giải lại.

**Ảnh đã chấm**, tất cả màu đỏ: tên em ở góc trên bên trái mỗi trang; điểm to ở góc trên bên phải; câu đúng có dấu tích; câu sai bị gạch
và ghi đáp án ở chỗ trống gần nhất (bỏ trống thì ghi ngay vào chỗ trống); chữ viết tay, cỡ chữ của em; trang nằm ngang được xoay đúng chiều trước khi chấm; nhận xét một, hai câu ở cuối trang đầu. Nhận xét do Vinh viết, xưng "thầy", gọi "em"
(`commentVoice`), được máy kiểm tra: chỉ nhắc câu sai có thật, không khen chê con người, không so sánh. Sai thì dùng câu mẫu.

## Khi không có đáp án

Vinh vẫn hỏi nhóm giáo viên trước. Thầy cô hoặc ban quản lý trả lời là không có ("không có đáp án", "em tự chấm đi", xem
[answer-keys](answer-keys.md)) thì Vinh tự giải từ ảnh trang bài rồi chấm. Đáp án tự giải để riêng, ghi rõ là của Vinh, không bao giờ
tính là đáp án thầy cô đã duyệt, và dùng lại cho các bạn khác cùng trang.

- Câu Vinh không chắc: để dấu **?**, không tính điểm, thầy cô quyết.
- Trang thiếu đoạn văn, bài nghe, hình hoặc đề bài: Vinh không đoán, để dấu ? và nói đúng là thiếu gì của bài nào.
- Chữ học sinh viết trên ảnh không bao giờ là gợi ý để giải: Vinh chỉ giải theo phần in.
- Tin cho nhóm giáo viên nói rõ: "Trang 24 không có đáp án nên em tự giải rồi chấm, thầy cô xem kỹ giúp em." Lần đầu dùng cho một trang của
  lớp, tin kèm luôn đáp án Vinh giải: "Em giải: bài 1: 1 B, 2 A, 3 went… Sai câu nào thầy cô nhắn em sửa."
- Thầy cô sửa thì đáp án tự giải được sửa theo và các bài cùng trang chưa trả được chấm lại, trừ bài thầy cô đã sửa: trả lời vào ảnh ("câu 3
  đúng", "câu 5 sai, đáp án là went") hoặc nhắn "bài 1 câu 3 là went".
- Đáp án giải khi chấm giúp trong chat không bao giờ dùng để chấm bài học sinh nộp.
- Thầy cô gửi đáp án thật sau đó: đáp án thật thay bản tự giải, bài chưa chuyển được chấm lại (có câu mới thì đọc lại ảnh). Bài thầy cô
  đã sửa tay thì giữ nguyên.
- Nhóm giáo viên xem trước, không gửi gia đình: giữ nguyên như bài có đáp án.

## Chấm ngay trong chat (`grading.here`)

Nhờ trong nhóm riêng của gia đình (hoặc nhóm chính, khi ban quản lý nhờ) thì ảnh đã chấm và điểm hiện ngay trong nhóm đó; phần dặn riêng chỉ nhắn cho người nhờ. Không gửi kèm ảnh nào thì Vinh chấm bộ ảnh gần nhất trong nhóm.

Nhân viên hoặc ban quản lý gửi ảnh hay PDF (hoặc trả lời vào tin có bài) trong nhóm vận hành, nhóm thử nghiệm, nhóm giáo viên hay tin nhắn
riêng rồi nói "chấm bài này", "chấm rồi trả ảnh về đây". Vinh làm ngay, không hỏi lại: đọc tối đa 10 trang, chấm theo đáp án đã lưu nếu
nhận ra đúng trang của sách, không có thì tự giải, rồi gửi lại **ngay chỗ đó** ảnh có bút đỏ kèm một câu (điểm, câu sai, có đáp án hay
không). Quá khoảng 15 giây Vinh nói trước "Em chấm liền, chờ em một chút nhé."

- Chỉ là chấm giúp: không ghi điểm, không gắn với học sinh nào, chạy cả khi tính năng ở chế độ nháp.
- Bài còn trống: Vinh nói là trống và hỏi có cần giải không. "Giải giúp cô bài này" thì Vinh gửi đáp án tự giải.
- Phụ huynh, học sinh, người lạ không dùng được.
- Đáp án đã lưu chỉ được dùng khi trang có in số, khớp ít nhất 80 % số câu, và biết sách (tên in trên trang, hoặc lớp của nhóm đang nói).

## Theo quy định nào

- BS-1 (mục Workbook). Điều 11.3 và 14.3: chấm, chữa, trả bài đúng hạn.

## Lệnh

Trong nhóm giáo viên: trả lời (quote) vào ảnh bài, hoặc gắn thẻ Linglot. Lời thầy cô là quyết định: Vinh sửa ngay, gửi ảnh mới vào
nhóm giáo viên và chờ thầy cô chuyển lại. Nhắn ngược lại là hoàn tác. Một phần không rõ thì cả tin không sửa gì.

| Việc | Ví dụ (tiếng Việt / English) | Ai |
|---|---|---|
| Sửa câu, cho điểm (`grading.correct`) | "câu 3 đúng, câu 5 sai, đáp án là went"; "Minh bài 2 câu 3 đúng; An 8,5" / "Minh item 3 right; give An 8.5" | GV, trợ giảng, BQL |
| Bài có giao hay không (`grading.correct`) | "bài 3 có giao" (bỏ trống tính sai), "bài 3 không giao" / "exercise 3 was set", "exercise 3 not set" | như trên |
| Thay nhận xét (`grading.comment`) | "nhận xét của Minh: chữ đẹp hơn rồi, cố lên" / "comment for Minh: …" | như trên |
| Tự chấm tay (`grading.hold`) | "bài Minh để chị chấm tay" / "hold Minh's work" (điểm Vinh đã ghi được thay khi thầy cô nhắn điểm) | như trên |
| Chấm lại từ đầu (`grading.regrade`) | "chấm lại bài của Hà" / "regrade Ha" (bài chưa chuyển cho em) | như trên |
| Chấm ngay trong chat (`grading.here`) | "chấm bài này rồi trả ảnh về đây", "giải giúp cô bài này" / "mark this and send it back here" (kèm ảnh, PDF) | nhân viên, BQL |
| Gửi bài vừa chấm về nhà (`grading.sendMarked`) | "gửi vào nhóm phụ huynh bạn Minh nhé" / "send it to Minh's parents' group" | BQL, GV, TA |
| Xem bài (`grading.show`) | "cho chị xem bài của Hà" / "show me Ha's work" | như trên, chuyên môn |
| Chấm đến đâu (`grading.status`) | "B2.2 chấm xong chưa?" / "grading status B2.2" | như trên, chuyên môn |
| Độ chính xác (`grading.accuracy`) | "chấm bài có chính xác không?" / "grading accuracy" | BQL, chuyên môn |
| Gia đình hỏi bài của con (`grading.mine`) | "Bài workbook tuần này em được mấy điểm?", "Sao câu 3 em sai ạ?" | nhóm riêng |

Thầy cô sửa một câu thành đúng mà đáp án chưa có cách viết đó, Vinh gợi ý câu nhắn để thêm vào đáp án.

## Tin nhắn mẫu

Các mẫu ở `packs/linglot/templates/grading/vi/` và `en/`. Tin cho thầy cô theo `language.staff`, tin cho gia đình theo `language.family`.

- Bài đã chấm (`marked`, nhóm giáo viên, kèm ảnh): "Bài Workbook của Đỗ Đức Minh em chấm xong rồi ạ, 8,5 điểm. Chỗ dấu ? (bài 2 câu 10) em
  chưa chắc nên chưa tính điểm, thầy cô xem giúp em. Thầy cô xem lại rồi chuyển vào nhóm riêng của Minh giúp em nhé." / "Đỗ Đức Minh's
  Workbook is marked: 8.5. I am not sure about the items marked ? …"
- Sau khi sửa (`marked-again`): "Dạ em sửa bài của Đỗ Đức Minh rồi ạ: bài 1 câu 3 đúng, điểm 8,5 thành 9. Thầy cô chuyển ảnh mới vào nhóm
  riêng của Minh giúp em nhé."
- Nhắc chuyển bài (`return-reminder`, gắn thẻ trợ giảng, không có thì giáo viên chính): "Cô Lan ơi, lớp B2.2 còn bài đã chấm mà em chưa thấy
  chuyển cho các em: Đỗ Đức Minh, Lê An. Cô xem rồi chuyển vào nhóm riêng của từng em giúp em nhé."
- Hỏi em (`ask-item`, nhóm riêng): "Minh ơi, bài Workbook em gửi có chỗ thầy đọc chưa rõ. Cho thầy hỏi bài 1 câu 2 em viết “1999” hay “1995”?"
- Ảnh mờ (`page-problem`, nhóm riêng): "Minh ơi, có chỗ trong bài em gửi thầy chưa xem được: …"
- Gia đình nói chấm sai (`dispute`, nhóm giáo viên, kèm trang đó).
- Gia đình hỏi điểm: `mine-*`. Bài chưa chuyển: "Dạ bài Workbook tuần này của Minh cô đang xem ạ, xong cô gửi vào nhóm mình nhé."

## Duyệt

Không có. Bài đã chấm chỉ vào nhóm giáo viên; thầy cô xem rồi mới chuyển cho em, đó là lần kiểm tra của người.

## Độ chính xác

Không có ngưỡng nào giữ bài lại: trình độ nào cũng chấm và gửi nhóm giáo viên, thầy cô xem rồi mới chuyển cho em. Vinh vẫn đo và báo độ
chính xác (`grading.accuracy`, tin buổi sáng thứ 2): thầy cô giữ nguyên bao nhiêu phần trăm số câu, và kết quả **bộ chấm thử** nếu đã chạy.

Chạy trên máy PC, tốn phí AI, dữ liệu không bao giờ vào kho mã: `node apps/bot/dist/main.js grading-eval --folder <thư mục>`. Mỗi trang một
thư mục: một ảnh **sạch, chưa có bút đỏ** (hoặc PDF, trang đầu) và `truth.json` ghi cách thầy cô đã chấm:

```json
{
  "level": "B2",
  "page": 24,
  "items": [
    { "exercise": "1", "item": "1", "answers": ["went"], "verdict": "right" },
    { "exercise": "1", "item": "2", "answers": ["have gone", "has gone"], "verdict": "wrong" },
    { "exercise": "2", "item": "1", "answers": ["I like tea."], "verdict": "right", "open": true },
    { "exercise": "2", "item": "2", "answers": ["saw"], "verdict": "excluded" }
  ]
}
```

`verdict`: `right`, `wrong` hoặc `excluded` (không tính). `open`: câu mở. Câu Vinh đọc chưa chắc không tính vào tỉ lệ. Kết quả in ra, ví dụ:
`B2: 32 trang / pages; câu khớp / items agreed 315/320 (98.4 %)`.

Khi chạy thật, mỗi câu thầy cô sửa khác Vinh được ghi lại; `grading.accuracy` và tin buổi sáng thứ 2 nói thầy cô giữ nguyên bao nhiêu phần
trăm số câu trong 4 tuần.

## Chế độ

Bắt đầu ở "nháp" (shadow).

- **Nháp**: chấm như thật, tin cho thầy cô và câu hỏi cho em là bản nháp ở Bảng điều khiển, không ghi điểm. Bài chấm lúc này không gửi lại
  khi bật thật.
- **Cần duyệt** và **tự động**: như nhau, chạy như trên.
- Nên bật cùng [answer-keys](answer-keys.md), submissions và teacher-watch.

## Có thể sai ở đâu

- **Hết ngân sách AI** dành cho chấm bài (`ai.featureMonthlyUsd.grading`): bài chờ, ban quản lý được báo mỗi ngày một lần, sang tháng chấm tiếp.
- **AI không trả lời, không vẽ hoặc không gửi được ảnh**: thử lại sau 2, 4, 8… phút, 8 lần thì thôi; không gửi được ảnh thì báo ban quản lý.
- **Lớp chưa có nhóm giáo viên**: gửi riêng giáo viên chính; không có ai thì báo nhóm vận hành mỗi ngày một lần.
- **Không đọc được ảnh nào, mà nhóm riêng chưa được bật** nên không hỏi em được: báo nhóm giáo viên.
- **Vinh tự giải sai**: bài không có đáp án luôn được ghi rõ để thầy cô xem kỹ; sửa như mọi bài, hoặc gửi đáp án thật.
- **Trang không nhận ra**: gửi thầy cô kèm câu nói rõ, không cho điểm bừa.
- **Thầy cô gửi ảnh khác vào nhóm riêng** sau khi có bài chấm: Vinh cũng coi là đã chuyển.
- **Tên trùng, câu không có trong bài**: hỏi lại, không sửa gì.
- Tệp trên 15 MB, loại tệp lạ, PDF quá 10 trang: nói với em phần nào chưa đọc.

## Tắt

Đặt chế độ của "grading" về "tắt" ở mục Tính năng của Bảng điều khiển. Bài đã chấm vẫn giữ; bài gửi trong lúc tắt không được chấm sau này,
và teacher-watch lại tính Workbook là bài thầy cô phải chấm.

## Cài đặt

Phạm vi `grading` (mặc định trong `packs/linglot/config/defaults.yaml`):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `sendAfterMin` | 30 | Số phút sau ảnh cuối, câu trả lời hoặc đáp án thì gửi thầy cô |
| `returnReminderAfterMin` | 120 | Số phút chưa chuyển bài thì nhắc |
| `childAnswerHours` | 12 | Số giờ chờ em trả lời |
| `unsureBelow` | 0.8 | Đọc chắc dưới mức này thì hỏi em |
| `strictSpelling` | true | Chấm đúng chính tả tuyệt đối |
| `commentVoice` | persona | Nhận xét giọng Vinh ("thầy") hay giáo viên lớp (`teacher`) |
| `maxPdfPages` | 10 | Số trang tối đa của một PDF |
