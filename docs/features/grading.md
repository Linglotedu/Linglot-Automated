# Chấm bài workbook / Workbook grading (grading)

## Mục đích

Vinh chấm bài workbook như một trợ giảng cẩn thận: đọc từng trang bài học sinh gửi, chấm bằng máy theo đáp án giáo viên đã
duyệt (tính năng "Đáp án để chấm bài", `answer-keys`), rồi để bài chấm vào lượt chờ giáo viên duyệt của lớp. Điểm do máy
tính, không bao giờ do AI cho. Câu đọc không chắc thì để giáo viên quyết, không bao giờ tính sai. Chưa có gì gửi cho học
sinh cho đến khi giáo viên duyệt: sáng Chủ nhật giáo viên nhận lượt bài cả tuần qua tin nhắn riêng, sửa bằng lời nhắn
bình thường và duyệt bằng "ok". Duyệt xong, Vinh gửi bài đã đánh dấu kèm điểm và nhận xét vào nhóm riêng của gia đình
từng bạn, ghi điểm cho thống kê tuần, và trả lời học sinh, phụ huynh hỏi về bài của chính con.

## Ai dùng

- Học sinh, phụ huynh: gửi bài như Giai đoạn 2 (ảnh hoặc PDF vào nhóm riêng). Nhận một câu nhắn khi có ảnh không đọc được,
  và bài đã chấm (ảnh đánh dấu đỏ, điểm, nhận xét) sau khi giáo viên duyệt. Hỏi Vinh trong nhóm riêng về điểm hay một câu
  ("Bài workbook tuần này em được mấy điểm?", "Sao câu 3 em sai ạ?"); nói chấm sai ("Cô chấm nhầm câu 5 của cháu rồi ạ") thì
  giáo viên được báo kèm trang bài đó.
- Giáo viên (GV) của lớp: nhận lượt bài chấm qua tin nhắn riêng, sửa và duyệt (xem "Lệnh"). Được báo tên các bạn đang chờ
  đáp án hay chờ ngân sách. Trợ giảng (người) của lớp sửa được như giáo viên.
- Ban quản lý (BQL): được báo mỗi ngày một lần khi hết phần ngân sách AI tháng dành cho chấm bài; được báo 11:00 thứ 2 khi
  lượt bài của lớp chưa được duyệt, và duyệt thay được. Chuyên môn xem được tình hình chấm bài. Ban quản lý và chuyên môn hỏi
  được độ chính xác chấm bài theo trình độ (`grading.accuracy`); sáng thứ 2 tin buổi sáng có một dòng cho mỗi trình độ.
- Chỉ chấm lớp có trợ giảng là Vinh (`ta: "bot"`). Lớp có trợ giảng là người thì trợ giảng chấm (Q-15).

## Khi nào chạy

- **Khi bài được ghi nhận** (sự kiện `submission.recorded` của tính năng "submissions"): bài vào hàng chờ chấm.
- **Mỗi phút** (việc `tick`): bài nào xong đợt ảnh (học sinh ngừng gửi `submissions.burstMinutes` phút) thì được chấm:
  1. Chỉ chấm bài workbook; bài bổ trợ chỉ chấm khi tên bài ghi trang sách và các trang đó đều có đáp án.
  2. Tìm trang sách: các trang tên bài tập ghi ("Workbook trang 24", "WB p. 24-25"); tên không ghi trang thì là mọi trang
     của sách lớp đã có đáp án. Trang tên bài ghi mà chưa có đáp án thì bài **chờ đáp án** (không gọi AI) và giáo viên được
     hỏi qua tính năng "Đáp án để chấm bài" (`key.missing`), mỗi trang một lần.
  3. Làm trang: ảnh xoay thẳng, thu nhỏ; PDF vẽ thành từng trang (tối đa `maxPdfPages`). Ảnh gửi lại lần hai (cùng một
     trang) không chấm lại.
  4. AI tầng nhìn ảnh đọc từng trang theo khuôn `packs/linglot/prompts/answers-extract.v1.md`, chỉ được chọn trong các
     trang ở bước 2 và các bài, câu của đáp án: với mỗi câu là chữ học sinh viết, độ chắc chắn và chỗ trên trang. Mỗi
     trang chỉ đọc một lần (lưu lại; khởi động lại hay chờ ngân sách không đọc lại).
  5. Chấm bằng máy: 10 × số câu đúng ÷ (số câu đúng + sai), làm tròn 0,25 (ví dụ 18 đúng, 1 sai, 1 chưa chắc → 9,47 → 9,5).
     Câu đọc với độ chắc chắn dưới `unsureBelow` (0,8) là "chưa chắc": không tính đúng, không tính sai, giáo viên quyết.
     Trang không khớp trang nào thì cả trang "chưa chắc", không có số trang ("trang?" cho giáo viên).
  6. Viết nhận xét (xem "Nhận xét" dưới đây).
  7. Lưu thành bài chấm nháp trong lượt của lớp theo tuần (bảng `p_linglot_gradings`), ghi là nộp muộn nếu muộn (F-2).
- **Khi đáp án được duyệt hoặc sửa** (`key.approved`): bài đang chờ đáp án được chấm ở phút sau; bài nháp của trang đó
  được chấm lại theo đáp án mới từ bản đọc đã lưu (không gọi AI), trừ bài giáo viên đã sửa một câu, cho điểm hay sửa nhận xét.
- **Duyệt** (việc `review`, mỗi phút, mỗi bước một lần nhờ sổ bước `f_grading_steps`; giờ theo cài đặt):
  1. **Chủ nhật 08:00** (`batchAt`): bài chấm xong trong tuần của mỗi lớp gửi giáo viên của lớp qua tin nhắn riêng: một tin
     tóm tắt (từng bạn, điểm, số câu chưa chắc, trang chưa nhận ra, nộp muộn; các bạn chờ đáp án hay chờ ngân sách), tin
     này là yêu cầu duyệt (#A…, người duyệt là giáo viên; lớp chưa có giáo viên thì ban quản lý); sau đó là ảnh bài đã đánh
     dấu đỏ (bản cho giáo viên, có dấu ?), bạn có câu chưa chắc trước, mỗi bạn một tin, tối đa `imagesPerMessage` (8) ảnh
     một tin. Chưa có bài nào chấm xong mà có bạn đang chờ thì chỉ một tin báo ai đang chờ.
  2. **18:00 mỗi ngày** (`lateBatchAt`): bài chấm xong sau khi lượt của tuần đã gửi (bài nộp muộn, bài chấm lại) gửi thêm
     thành một lượt mới (tin tóm tắt mới, chỉ ảnh của bài mới); lời duyệt lượt cũ không còn tác dụng.
  3. **Chủ nhật 20:00** (`reminderAt`): lượt bài còn chờ thì nhắc giáo viên một lần, kèm mã.
  4. **Thứ 2 11:00** (`bqlAt`): lượt bài của tuần trước vẫn chưa duyệt thì báo ban quản lý một lần (cảnh báo) và ghi nhận cho
     giáo viên theo Điều 19 b (chỉ ghi nhận, không có số tiền; thiết kế §1.7) nếu giáo viên đã được hỏi trước giờ nhắc.
  5. Yêu cầu duyệt hết hạn (24 giờ, cài đặt `commands.approvalHours`) mà lượt bài vẫn chờ thì Vinh hỏi lại ngay với mã mới
     (không gửi lại ảnh), tối đa một tuần sau giờ báo ban quản lý.
  Khởi động lại sau khi đã gửi thì không gửi lại. Ở chế độ nháp, tin tóm tắt và ảnh chỉ là bản nháp, không mở yêu cầu duyệt;
  bật "cần duyệt" sau đó thì 18:00 gửi thật.
- **Trả bài** (việc `returns`, mỗi phút): bài của lượt đã duyệt được gửi vào nhóm riêng của gia đình (chỉ nhóm một người đã
  xác nhận, `families.familyOf`): ảnh bản trả bài (không có dấu ?) kèm câu "Em gửi bài Workbook tuần này cô đã chấm nhé:
  8,5/10." và nhận xét ("Nhận xét của cô: …"). Điểm được ghi vào điểm tuần (`scores.record`, nguồn "bot", người duyệt, giờ trả)
  nên thống kê thứ 2 và câu hỏi điểm của gia đình đọc được. Mỗi bài trả một lần (khởi động lại không gửi lại). Giờ im lặng của
  hộp thư đi (`outbox.quietStart`–`quietEnd`, hiện 23:30–06:00) thì chờ đến sáng. Bạn chưa có nhóm gia đình đã xác nhận: chỉ ghi
  điểm, không gửi (tin lượt bài và tin duyệt xong nói rõ tên). Bài giáo viên chấm tay (`grading.hold`): không gửi gì. Không vẽ
  được trang bài sau 5 lần thử thì ghi điểm và báo ban quản lý.
- **Gia đình nói chấm sai** (`family.notice` loại dispute, tính năng "handoff"): bài đã trả trong 3 tuần gần nhất của bạn đó được
  ghi kèm câu gia đình nêu (nếu có), và giáo viên của lớp nhận qua tin nhắn riêng lời gia đình cùng trang bài có câu đó; trả
  lời vào ảnh ("câu 5 đúng") là sửa như thường. Chỉ khi lời gia đình nêu một câu hay có chữ về chấm bài (chấm, điểm, sai,
  nhầm, mark, graded); "cháu nộp bài rồi mà báo thiếu" thì chỉ handoff lo, giáo viên không nhận trang bài.
- **Bài đã duyệt mà Vinh không gửi** (lúc duyệt chưa có nhóm gia đình đã xác nhận, hay không vẽ được trang bài): về sau Vinh
  không gửi nữa. Gia đình hỏi thì Vinh nói bài đã chấm xong, chưa gửi được về nhóm này và đã báo cô; giáo viên nhận một tin
  riêng (một lần cho mỗi bài) nhờ gửi bài cho gia đình. Không bao giờ hứa "xong em gửi".
- **Sửa bài đã trả**: bản đọc lại nói "…, và gửi lại bài cho Minh"; sau "ok" gia đình nhận lại bài đã sửa kèm "Cô đã chấm lại
  câu 5 nhé: 9/10." (mỗi lần sửa gửi một lần) và điểm mới được ghi. Bài đã duyệt mà chưa trả thì lần trả gửi bản đã sửa.
- **Mỗi ngày 03:40** (việc `pages`): xóa các trang đã làm và các bản đã chấm (ảnh đánh dấu đỏ) sau 30 ngày, cùng lúc với
  ảnh gốc.

## Nhận xét

Mỗi bài chấm có một nhận xét ngắn (một, hai câu), viết bằng AI tầng viết theo khuôn
`packs/linglot/prompts/grading-comment.v1.md`, chỉ từ các dữ kiện của bài: điểm, các câu sai (chữ học sinh viết và đáp
án), tên các bài, giọng nhận xét và danh xưng của giáo viên. Không có tên học sinh, không có câu đúng. Bài đúng hết thì chỉ
khen. Nhận xét nói về bài làm, không bao giờ nói về khả năng của em, không so với bạn khác.

Máy kiểm tra nhận xét trước khi dùng, cả bản tiếng Việt lẫn tiếng Anh: câu nào được nhắc phải là câu sai, bài nào được nhắc
phải là bài của trang, số nào cũng phải có trong dữ kiện, chữ trong ngoặc kép phải là chữ học sinh viết hay đáp án của câu
sai, không có tên người, không có chữ khen chê khả năng ("giỏi", "kém") hay so sánh ("các bạn khác"), không quá hai câu.
Bài đúng hết thì nhận xét chỉ được khen, ngắn (tối đa 160 ký tự): không nhắc bài, câu hay số nào ngoài điểm, không khuyên
("xem lại", "kiểm tra", "lần sau", "check", "next time"…). Sai một điều là dùng nhận xét mẫu (`templates/grading/*/comment-plain.md`):

```
Điểm: 8,5. Em xem lại các câu cô đánh dấu nhé.
```
```
Score: 8.5. Please look again at the items your teacher marked.
```

Bài đúng hết dùng `comment-perfect.md`: "Điểm: 10. Em làm đúng hết cả bài rồi, cô khen em nhé!" / "Score: 10. Every answer
is right, and your teacher says well done!". Hết ngân sách, AI không trả lời, hay bài chưa chấm được câu nào thì cũng dùng
nhận xét mẫu, không gọi AI. "cô" là danh xưng của giáo viên lớp trong `persona.titles` (ví dụ "thầy"), không có thì "cô".

## Bài đánh dấu đỏ

Mỗi trang đã chấm được vẽ lại với dấu đỏ (`#E00000`, `packs/linglot/src/grading/annotate.ts`): ✓ cạnh câu đúng, đáp án
cạnh câu sai ("✗" khi không có đáp án để ghi), "?" cạnh câu chưa chắc (chỉ ở bản cho giáo viên), điểm ở góc trên bên phải
và nhận xét ở cuối trang (trên trang nếu cuối trang trống, không thì một dải trắng thêm dưới trang). Câu sai mà AI không
chỉ được chỗ trên trang thì ghi thành dòng "Bài 2, câu 4: has gone" dưới nhận xét; nhận xét luôn đứng đầu và luôn được vẽ,
dải trắng dài ra cho đủ chỗ (quá 30 câu như vậy thì dòng cuối ghi "… và N câu sai nữa"). Ký tự lạ mà XML không chứa được
(ký tự điều khiển trong chữ AI đọc ra) bị bỏ trước khi vẽ. Bản cho giáo viên và bản trả học sinh
chỉ khác nhau ở các dấu "?". Phông chữ đi kèm (`packs/linglot/assets/fonts`, DejaVu Sans Bold, đủ dấu tiếng Việt, kèm giấy
phép), nên máy nào cũng vẽ giống nhau. Các bản vẽ nằm trong thư mục `annotated` cạnh các trang; giáo viên nhận chúng
trong lượt bài (bước sau). Trang nào đã lưu mà không vẽ được thì cả lượt vẽ báo lỗi, không bao giờ trả về một bộ thiếu
trang, để không gửi cho học sinh hay giáo viên một phần bài.

## Theo quy định nào

- Điều 11.3 và Điều 14.3: chấm, chữa, trả bài đúng hạn.
- Thiết kế tính năng §5.1 bước 1–5 (`docs/archive/2026-12-18-feature-architecture.md`); F-2 (bài muộn vẫn chấm, ghi muộn),
  F-9 (ngân sách AI), Q-15 (lớp có trợ giảng là người), Q-17 (chính tả); Q-13 (giọng nhận xét); kế hoạch Giai đoạn 3,
  Task 5, 6, 7 và 8 (`docs/plans/2026-12-20-phase-3-grading.md`); quyết định 8 (đáp án chỉ cho câu sai của bài đã trả).
- Trả bài: thiết kế §5.1 "Returns"; giờ im lặng theo hộp thư đi (quyết định của người phát triển, ghi trong sổ của kế hoạch).
- Duyệt: thiết kế §5.1 "Review"; Điều 19 b (giáo viên không duyệt đúng hạn: chỉ ghi nhận cho ban quản lý, không số tiền, §1.7).

## Lệnh

Giáo viên, trợ giảng của lớp và ban quản lý; nhắn riêng cho Vinh (hoặc trong nhóm điều khiển, nhóm giáo viên). Trong nhóm
có phụ huynh, học sinh thì các câu này không làm gì (lời giáo viên nói với lớp không phải lệnh). Mọi thay đổi đều được đọc lại
(một yêu cầu duyệt #A… gửi riêng người nhắn, kèm điểm mới) và chỉ làm sau "ok"; khi còn lượt bài đang chờ duyệt thì ghi kèm
mã ("#A12 ok").

| Câu nhắn | Lệnh | Làm gì |
|---|---|---|
| "ok" (trả lời tin lượt bài, hoặc kèm mã) | duyệt lượt bài | Duyệt đúng lượt bài đó. Còn câu chưa chắc thì chưa duyệt và nói còn mấy câu. |
| "ok hết", "duyệt bài chấm lớp B2.2 (hết)" | `grading.approve` | Duyệt lượt bài của lớp; "hết" tính câu chưa chắc theo cách Vinh đọc. Ban quản lý dùng được. |
| "Minh câu 3 đúng, câu 5 sai; An 8,5", "An câu 5 sai, đáp án là went", "cho An 8,5", "B2.2: …" | `grading.correct` | Sửa câu đúng/sai (kèm đáp án nếu có) hay cho điểm; nhiều bạn trong một tin, một lần đọc lại với điểm mới. Trả lời vào ảnh bài của bạn nào thì không cần ghi tên. Hai bạn trùng tên thì hỏi bạn nào. |
| "Nhận xét của Minh: chữ đẹp hơn rồi, cố lên" | `grading.comment` | Thay nhận xét bằng nguyên lời giáo viên. |
| "Bài Minh để chị chấm tay" | `grading.hold` | Bỏ bài khỏi lượt duyệt, không gửi bài Vinh chấm; điểm giáo viên nhập sau ("Workbook B2.2: Minh 8"). |
| "Chấm lại bài của Hà" | `grading.regrade` | Bỏ bài chấm nháp, đọc lại ảnh từ đầu (tốn thêm chi phí AI). |
| "Cho chị xem bài của Hà" | `grading.show` | Gửi riêng ảnh bài chấm gần nhất của bạn đó. Chỉ tìm trong lớp người hỏi được xem; lớp khác thì từ chối, không nêu tên bạn nào. |
| "B2.2 chấm xong chưa?", "tuần này chấm bài đến đâu rồi?" | `grading.status` | Mỗi lớp: đã chấm, chờ duyệt (mã), đã duyệt, đã gửi lại, chấm tay, ai chờ đáp án hay ngân sách; trình độ đang chấm thử thì nói vì sao (xem "Độ chính xác"). Chỉ đọc; chuyên môn cũng hỏi được. |
| "Chấm bài có chính xác không?", "độ chính xác chấm bài B2", "grading accuracy" | `grading.accuracy` | Mỗi trình độ: 4 tuần qua giáo viên giữ nguyên bao nhiêu phần trăm số câu Vinh chấm, bao nhiêu phần trăm số bài điểm lệch không quá 0,25; bộ chấm thử đạt chưa; đã đạt ngưỡng §5.1 chưa. Chỉ đọc; ban quản lý, admin, chuyên môn (chuyên môn của một trình độ chỉ thấy trình độ đó). |

Học sinh, phụ huynh, trong nhóm riêng của gia đình (con lấy từ nhóm, không từ lời hỏi; nhóm lớp và nơi khác thì không trả lời):

| Câu nhắn | Lệnh | Làm gì |
|---|---|---|
| "Bài workbook tuần này em được mấy điểm?", "điểm tuần trước?" | `grading.mine` | Bài đã trả gần nhất (hay của tuần được hỏi): điểm, các câu chưa đúng, nhận xét. Bài chưa trả thì "cô đang chấm, xong em gửi em nhé" (với phụ huynh: "… gửi anh/chị nhé"), không có điểm. Bài đã duyệt mà Vinh không gửi: "cô đã chấm xong, nhưng em chưa gửi được về nhóm này; em đã báo cô gửi bài cho anh/chị ạ", và giáo viên được báo. |
| "Sao câu 3 em sai ạ?" | `grading.mine` | Chữ con viết ở câu đó và, chỉ khi câu đó sai trong bài đã trả, đáp án đúng. Bài chưa trả thì không bao giờ có đáp án. |
| "Cô chấm nhầm câu 5 của cháu rồi ạ" | `family.notice` (dispute) | Vinh trả lời một câu, giáo viên được báo kèm trang bài (xem "Khi nào chạy"). |

Câu trả lời cho gia đình viết từ dữ liệu bài chấm (bộ soạn câu của Giai đoạn 2, kiểm tra không bịa; sai thì dùng câu mẫu).

Sau "ok" cho phần sửa: điểm và câu được ghi, mỗi câu giáo viên quyết khác Vinh được ghi làm dữ liệu độ chính xác, ảnh bài được
vẽ lại và gửi giáo viên, lượt bài vẫn chờ duyệt. Câu giáo viên chấm đúng mà đáp án chưa có cách viết đó thì Vinh đưa câu lệnh
thêm vào đáp án để gõ ("trang 24 sách … bài 1 câu 3 chấp nhận cả has gone"). Sửa bài đã trả thì bản đọc lại nói "…, và gửi
lại bài cho Minh" và sau "ok" gia đình nhận lại bài đã sửa; bài đã duyệt chưa trả thì lần trả gửi bản đã sửa; bạn chưa có nhóm
gia đình thì chỉ ghi điểm mới.

## Tin nhắn mẫu

Gửi vào nhóm riêng của học sinh (chỉ nhóm đã được người xác nhận, mỗi bài một lần), ngôn ngữ theo `language.family`,
khi có ảnh hay tệp không làm thành trang được (`templates/grading/*/page-problem.md`):

```
Em chưa đọc được một phần bài vừa gửi:
- Ảnh 2: ảnh nhỏ quá, không đọc rõ chữ
- Trang 3: ảnh mờ hoặc tối quá, không đọc rõ chữ
Anh/chị chụp lại phần đó cho rõ rồi gửi vào đây giúp em nhé.
```
```
I could not read part of the homework just sent:
- Photo 2: the photo is too small to read
- Page 3: the photo is too blurred or dark to read
Please take that part again, clearly, and send it here.
```

Tin lượt bài cho giáo viên (`templates/grading/*/batch.md`, ngôn ngữ theo `language.staff`; mã #A… nối ở cuối):

```
Bài workbook lớp B2.2 tuần 21/12–27/12: em đã chấm 2 bài, chờ cô duyệt.
1. Đỗ Đức Minh: 8,5 · 1 câu chưa chắc
2. Lê An: 7 · nộp muộn
Chưa chấm được vì chờ đáp án: Phạm Minh Hiền.
Dấu ? trên ảnh là câu em đọc chưa chắc (không tính sai). Cô quyết từng câu, hoặc trả lời “ok hết” để tính theo cách em đọc.
Sửa thì cô nhắn, ví dụ “Minh câu 3 đúng, câu 5 sai; An 8,5” (trả lời vào ảnh bài của bạn nào thì không cần ghi tên). Đúng hết thì cô trả lời “ok”. Ảnh bài đã chấm ở các tin sau.
```
```
Workbook of B2.2, week 21/12–27/12: I graded 2 pieces of work, waiting for your approval.
1. Đỗ Đức Minh: 8.5 · 1 unsure item
2. Lê An: 7 · late
Not graded yet, waiting for an answer key: Phạm Minh Hiền.
A ? on a page marks an answer I could not read for sure (never counted wrong). Decide each one, or reply “ok hết” (all as I read them).
To correct, write for example “Minh câu 3 đúng, câu 5 sai; An 8,5” (item 3 right, item 5 wrong; An 8.5); replying to a student's page needs no name. If everything is right, reply “ok”. The graded pages follow in the next messages.
```

Lượt bài muộn bắt đầu "Bài workbook nộp muộn lớp …" / "Late workbook of …". Nhắc Chủ nhật 20:00
(`templates/grading/*/batch-reminder.md`): "Nhắc cô: lượt bài workbook em chấm của lớp B2.2 tuần 21/12–27/12 vẫn chờ cô
duyệt (#A12). …" / "Reminder: the workbook batch I graded for B2.2, …". Báo ban quản lý 11:00 thứ 2 (cảnh báo): "Bài chấm
lớp B2.2 tuần 21/12–27/12 chưa được giáo viên duyệt" / "The graded work of B2.2 for 21/12–27/12 is not approved by the GV",
kèm cách duyệt thay ("duyệt bài chấm lớp B2.2").

Đọc lại phần sửa (yêu cầu duyệt gửi riêng người nhắn):

```
Em sẽ sửa:
Đỗ Đức Minh: bài 1 câu 3 → đúng, điểm 6,75 → 7,5
Lê An: điểm 10 → 8,5 (điểm của cô)
Đúng không ạ? Cô trả lời “ok” (kèm mã bên dưới nếu còn lượt bài đang chờ duyệt).
```

Dòng cho tin lượt bài của giáo viên khi có bạn chờ ngân sách (`templates/grading/*/budget-waiting.md`):

```
Chưa chấm được vì hết ngân sách tháng: Đỗ Đức Minh, Lê An.
```
```
Not graded yet because this month's budget is used up: Đỗ Đức Minh, Lê An.
```

Tin lượt bài có thêm một dòng khi có bạn chưa có nhóm gia đình đã xác nhận: "Chưa có nhóm gia đình đã xác nhận (duyệt xong em
chỉ ghi điểm, không gửi bài): Phạm Hà." / "No confirmed family group (once approved I only record the score and send
nothing): Phạm Hà."

Trả bài cho gia đình (`templates/grading/*/return.md`, kèm ảnh bản trả bài, ngôn ngữ theo `language.family`):

```
Em gửi bài Workbook tuần này cô đã chấm nhé: 8,5/10.
Nhận xét của cô: Em làm tốt bài 1; câu 2 bài 2 em xem lại thì quá khứ của go là went nhé.
```
```
Here is the Workbook work this week, graded by your teacher: 8.5/10.
Comment from your teacher: Well done on exercise 1; in exercise 2 item 2, the past of go is went.
```

Bài gửi vào tuần sau (duyệt thứ 2) ghi "tuần 21/12–27/12" thay cho "tuần này". Với giọng `persona` (nhận xét của Vinh, không
phải lời giáo viên đã sửa) thì không có "Nhận xét của cô:". Gửi lại sau khi sửa (`rereturn.md`): "Cô đã chấm lại câu 5 nhé:
9/10." / "Your teacher has graded item 5 again: 9/10." (hay "đã chấm lại bài" khi đổi điểm, "đã sửa nhận xét" khi đổi nhận
xét), rồi nhận xét.

Trả lời gia đình (`mine-score`, `mine-item`, `mine-waiting`, `mine-unsent`, `mine-noitem`, `mine-none`; bộ soạn câu viết lại cho tự nhiên):
"Dạ bài Workbook tuần này của Minh được 5/10 ạ. Các câu chưa đúng: bài 1 câu 2. …"; "Dạ bài 1 câu 2: Minh ghi “goed”, đáp án
là “went” ạ."; "Dạ bài Workbook tuần này của Minh cô đang chấm, xong em gửi em nhé."

Giáo viên khi gia đình nói chấm sai (tin riêng, sau đó là trang bài): "Gia đình Đỗ Đức Minh (B2.2) không đồng ý với bài chấm
đã gửi (bài 1 câu 3): “…”. Bài ở tin sau; cô sửa thì trả lời vào ảnh, ví dụ “bài 1 câu 3 đúng”, em đọc lại rồi gửi lại cho
gia đình."

Cảnh báo cho BQL (mỗi ngày một lần khi có bài chờ ngân sách): "Chấm bài tạm dừng: hết ngân sách AI tháng" / "Grading
paused: the month's AI budget is used up", kèm số bài đang chờ và cách xử lý.

## Duyệt

Chấm xong chỉ là nháp. Giáo viên duyệt cả lượt của lớp (yêu cầu #A… trong tin tóm tắt); không bài nào về học sinh khi chưa
được duyệt. "ok" chỉ duyệt đúng lượt nó trả lời (giáo viên có hai lớp đang chờ thì phải trả lời vào tin hoặc ghi mã). Lời
duyệt một lượt cũ (đã có lượt mới hơn) không có tác dụng; bài chấm xong sau khi gửi lượt thì không bao giờ được duyệt khi giáo
viên chưa thấy: Vinh gửi lại cả lượt. Câu chưa chắc phải được quyết hoặc "ok hết"; bài không có câu nào chấm được phải có điểm
của giáo viên. Một "ok" chưa duyệt được vì vậy đã đóng yêu cầu cũ, nên Vinh mở lại lượt ngay với mã mới (không gửi lại ảnh) và
nói mã đó cùng cách nhắn "duyệt bài chấm lớp B2.2"; lời nhắc 20:00 và báo cáo thứ 2 luôn ghi mã đang mở. Sau 11:00 thứ 2 ban quản lý duyệt thay được. Mọi phần sửa đều đọc lại trước, duyệt bởi chính người sửa.

## Độ chính xác, chấm thử theo trình độ

Thiết kế §5.1 "Accuracy loop", kế hoạch Giai đoạn 3 Task 9.

- **Độ khớp với giáo viên** (`grading.accuracy`, dòng thứ 2 trong tin buổi sáng): theo từng trình độ (A2, B1, B2, C1, IELTS),
  trên các bài được duyệt trong 4 tuần gần nhất. *Câu*: số câu Vinh tự chấm đúng/sai mà giáo viên để nguyên, chia cho số câu
  Vinh tự chấm đúng/sai (câu "chưa chắc" và câu bỏ không phải là chấm của Vinh, không tính). *Điểm*: phần trăm số bài có điểm
  được duyệt lệch không quá ±0,25 so với điểm đầu tiên Vinh cho. Mọi lần giáo viên sửa khác Vinh được ghi
  (`p_linglot_disagreements`); sửa về như cũ thì xóa. Khi Giai đoạn 4 điền bạn giáo viên tự chấm trong tuần
  (`rotation.studentOf`, Điều 7.4), bài của bạn đó không có trong lượt duyệt (giữ lại, không bao giờ gửi về) và điểm Vinh được
  so với điểm giáo viên nhập (`scores.enter`).
- **Chấm thử theo trình độ (cổng trình độ)**: một trình độ ở trạng thái **chấm thử** cho đến khi bộ chấm thử (D-5) của trình độ
  đó khớp ít nhất `gate.evalItems` (95 %) số câu trên ít nhất `gate.evalPages` (30) trang. Trong lúc chấm thử, ở chế độ "cần
  duyệt" các lớp của trình độ đó vẫn được chấm nhưng **không gửi gì cho giáo viên và gia đình**: không có lượt bài, không nhắc,
  không báo ban quản lý, không trả bài. Lượt bài làm trong lúc chấm thử giữ im lặng mãi (bảng `f_grading_silent`), kể cả khi
  trình độ đạt sau đó: bài đã cũ, giáo viên đã tự chấm. `grading.status` nói trình độ đang chấm thử và vì sao (chưa chạy bộ
  chấm thử, hay chạy rồi được bao nhiêu trang, khớp bao nhiêu). Ở chế độ nháp lượt bài vẫn làm bản nháp như thường để Tri xem.
- **Ngưỡng §5.1** (câu ≥ 97 %, điểm trong ±0,25 ở ≥ 95 % số bài, đủ 4 tuần kể từ lần duyệt đầu tiên của trình độ): khi đạt lần
  đầu, ban quản lý được báo một lần (cảnh báo mức thông tin, 07:30 hằng ngày kiểm tra). Chỉ là báo tin: trong Giai đoạn 3 giáo
  viên vẫn duyệt mọi lượt; bớt duyệt là việc quyết sau (T-7).

### Lệnh chạy bộ chấm thử (trên máy PC)

```
node apps/bot/dist/main.js grading-eval --folder <thư mục bộ chấm thử> [--data <thư mục dữ liệu>]
```

Trên máy đã cài, chạy bằng tệp `bot.mjs` của bản đang dùng với cùng tham số. Bot có thể đang chạy. Lệnh đọc từng trang,
chấm bằng AI tầng nhìn ảnh thật của máy (tính vào phần ngân sách chấm bài; hết thì dừng và nói), so với điểm giáo viên, in kết
quả từng trình độ rồi ghi vào cơ sở dữ liệu (`p_linglot_grading_eval`, mỗi trình độ một dòng, lần chạy sau thay lần trước); bot
dùng ngay. Chỉ in số: không in, ghi nhật ký hay giữ ảnh, tên hay chữ học sinh viết (trang đã làm nằm trong thư mục tạm, xóa khi
xong). Bộ chấm thử là dữ liệu thật nên **không bao giờ đưa vào kho mã**.

Mỗi trang một thư mục (tên tùy ý, lồng nhau được), trong đó một ảnh (`.jpg`, `.png`, `.webp`, `.heic`) hoặc một PDF (chỉ trang
đầu) và tệp `truth.json` là cách giáo viên đã chấm trang đó:

```json
{
  "level": "B2",
  "page": 24,
  "items": [
    { "exercise": "1", "item": "1", "answers": ["went"], "verdict": "right" },
    { "exercise": "1", "item": "2", "answers": ["have gone", "has gone"], "verdict": "wrong" },
    { "exercise": "1", "item": "3", "answers": ["saw"], "verdict": "excluded" }
  ],
  "score": 5
}
```

`level`: A2, B1, B2, C1 hoặc IELTS. `page`: trang sách. `items`: mỗi câu với các đáp án được chấp nhận (đáp án của trang) và
giáo viên chấm `right` (đúng), `wrong` (sai) hay `excluded` (không tính). `score` (không bắt buộc): điểm giáo viên cho; không có
thì tính từ các câu. Một trang hỏng (thiếu ảnh, `truth.json` sai mẫu, AI không đọc được) được báo theo số thứ tự và không tính.

Kết quả in ra, ví dụ: `B2: 32 trang / pages; câu khớp / items agreed 310/320 (96.9 %); điểm lệch ≤ 0,25 / scores within 0.25
29/32 (90.6 %); ĐẠT / PASSED`. Câu khớp: số câu Vinh chấm đúng/sai giống giáo viên, chia cho số câu Vinh chấm đúng/sai (câu Vinh
đọc chưa chắc không tính, giống lúc chấm thật).

## Chế độ

Bắt đầu ở "nháp" (shadow); cao nhất là "cần duyệt" (confirm): trong Giai đoạn 3 giáo viên duyệt mọi lượt bài.

- **Tắt**: không ghi bài vào hàng chờ, không chấm.
- **Nháp** và **cần duyệt**: chấm như trên (bài chấm là dữ liệu nội bộ). Ở nháp, câu nhắn học sinh gửi lại ảnh, tin lượt bài
  và ảnh bài cho giáo viên chỉ là bản nháp, không tới Zalo; không mở yêu cầu duyệt, không nhắc, không báo ban quản lý, lệnh
  sửa chỉ nói sẽ sửa gì. Vì không lượt nào được duyệt nên không bài nào được trả, không điểm nào được ghi.
- **Cần duyệt**: bài chỉ về gia đình sau khi giáo viên (hay ban quản lý) duyệt lượt bài; không có đường nào khác. Trình độ
  chưa đạt bộ chấm thử thì chấm im lặng (xem "Độ chính xác").

## Có thể sai ở đâu

- **Hết ngân sách**: trước mỗi lần gọi AI, Vinh xem chi phí tháng (`ai.spend()`). Hết phần dành cho chấm bài
  (`ai.featureMonthlyUsd.grading`, mặc định 20 trong 30 USD) hay hết tháng thì bài chờ, không gọi AI; BQL được báo mỗi ngày
  một lần; sang tháng mới (hay tăng phần ngân sách) thì chấm tiếp. Chấm bài không bao giờ là việc "thiết yếu" vượt giới hạn.
- **AI không trả lời**: bài thử lại ở các phút sau, quá 3 lần thì bỏ và ghi nhật ký.
- **Ảnh, tệp xấu**: tệp lớn quá 15 MB, ảnh trên 40 triệu điểm ảnh (đọc từ đầu tệp, chưa mở ảnh), loại tệp lạ, ảnh nhỏ quá
  thì không làm trang; PDF vẽ trong một luồng riêng, không chạy mã trong tệp, quá 60 giây hay quá 512 MB bộ nhớ thì bỏ.
  Học sinh được nhắn gửi lại.
- **Nhận xét bịa**: máy kiểm tra như ở mục "Nhận xét"; sai thì dùng nhận xét mẫu. Giáo viên vẫn xem và duyệt từng chữ.
- **Thiếu phông chữ** (bản phát hành hỏng): tự kiểm tra (`self-test`) vẽ thử dấu đỏ có dấu tiếng Việt và báo lỗi.
- **Chưa biết lớp dùng sách nào**: bài chờ đáp án, giáo viên được hỏi "Lớp B2.2 dùng sách nào ạ?".
- **Bài chưa xác định là workbook** (chưa xếp vào bài tập nào): không chấm.
- **Gửi ảnh qua Zalo**: kênh Zalo hiện chưa gửi được ảnh; tin ảnh bài cho giáo viên sẽ báo lỗi gửi cho đến khi kênh hỗ trợ
  (tin tóm tắt và yêu cầu duyệt vẫn đi). Vì vậy **không bật "cần duyệt" trên Zalo cho đến khi kênh gửi được ảnh** (một thay
  đổi ở lõi, `ZaloChannel.send` với `images`, việc của Tri; chưa làm): nếu không, giáo viên sẽ duyệt bài mình chưa xem.
- **Tên không rõ**: tên trùng hai bạn hay không có trong lớp thì Vinh hỏi lại cả tin, không sửa gì (không bao giờ sửa một
  nửa). Câu không có trong bài, hay có ở hai bài khác nhau, cũng hỏi lại.
- **Giáo viên không duyệt**: nhắc 20:00 Chủ nhật, báo ban quản lý 11:00 thứ 2; yêu cầu hết hạn thì hỏi lại với mã mới.
- **Nhóm gia đình chưa xác nhận hay có hai nhóm**: không gửi (không đoán nhóm), chỉ ghi điểm; tin lượt bài nói tên bạn đó.
- **Trình độ chưa chạy bộ chấm thử**: ở "cần duyệt" các lớp của trình độ đó chấm im lặng, giáo viên không nhận gì;
  `grading.status` nói vì sao. Chạy `grading-eval` trên máy PC với bộ chấm thử của trình độ đó.
- **Gia đình hỏi trong nhóm lớp**: `grading.mine` không trả lời ở nhóm lớp (không nói bài của một bạn trước cả lớp).
- **Gửi ảnh qua Zalo** (như trên): bài trả cho gia đình cũng là tin có ảnh, nên cũng chờ kênh gửi được ảnh.

## Tắt

Đặt chế độ của "grading" về "tắt" ở mục Tính năng của Bảng điều khiển. Bài đã chấm vẫn giữ; bài gửi trong lúc tắt không
được chấm sau này.

## Cài đặt

Phạm vi `grading` (mặc định trong packs/linglot/config/defaults.yaml), theo từng lớp được:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `unsureBelow` | 0.8 | Độ chắc chắn tối thiểu khi đọc một câu; dưới mức này giáo viên quyết. Sửa cần gõ xác nhận. |
| `maxPdfPages` | 10 | Số trang tối đa được chấm của một tệp PDF. |
| `strictSpelling` | true | Chấm đúng chính tả tuyệt đối; tắt thì cho sai một chữ cái ở từ dài từ 5 chữ. Sửa cần gõ xác nhận. |
| `batchAt` | 08:00 | Giờ gửi giáo viên lượt bài chấm cả tuần (Chủ nhật). |
| `reminderAt` | 20:00 | Giờ nhắc giáo viên duyệt (Chủ nhật). |
| `bqlAt` | 11:00 | Giờ báo ban quản lý khi lượt bài tuần trước chưa duyệt (thứ 2). |
| `lateBatchAt` | 18:00 | Giờ gửi lượt bài muộn mỗi ngày (nếu có). |
| `imagesPerMessage` | 8 | Số ảnh bài chấm tối đa trong một tin gửi giáo viên. |
| `gate.evalItems` | 0.95 | Cổng trình độ: phần câu khớp tối thiểu của bộ chấm thử (không theo lớp). |
| `gate.evalPages` | 30 | Cổng trình độ: số trang tối thiểu của bộ chấm thử. |
| `commentVoice` | teacher | Giọng nhận xét: `teacher` (giáo viên lớp nói với em, "cô/em"; Vinh chuyển lời) hay `persona` (giọng của Vinh). Giáo viên duyệt đúng từng chữ (Q-13). |

Phần ngân sách AI của chấm bài là cài đặt `ai.featureMonthlyUsd` (chỉ Tri sửa).
