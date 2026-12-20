# Chấm bài workbook / Workbook grading (grading)

## Mục đích

Vinh chấm bài workbook như một trợ giảng cẩn thận: đọc từng trang bài học sinh gửi, chấm bằng máy theo đáp án giáo viên đã
duyệt (tính năng "Đáp án để chấm bài", `answer-keys`), rồi để bài chấm vào lượt chờ giáo viên duyệt của lớp. Điểm do máy
tính, không bao giờ do AI cho. Câu đọc không chắc thì để giáo viên quyết, không bao giờ tính sai. Chưa có gì gửi cho học
sinh cho đến khi giáo viên duyệt (phần duyệt và trả bài làm ở các bước sau của Giai đoạn 3).

## Ai dùng

- Học sinh, phụ huynh: gửi bài như Giai đoạn 2 (ảnh hoặc PDF vào nhóm riêng). Chỉ nhận một câu nhắn khi có ảnh không đọc được.
- Giáo viên (GV) của lớp: duyệt lượt bài chấm (các bước sau). Được báo tên các bạn đang chờ vì hết ngân sách.
- Ban quản lý (BQL): được báo mỗi ngày một lần khi hết phần ngân sách AI tháng dành cho chấm bài.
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
  Task 5 và 6 (`docs/plans/2026-12-20-phase-3-grading.md`).

## Lệnh

Không có. Các lệnh của giáo viên ("ok", "Minh bài 2 câu 3 đúng", "B2.2 chấm xong chưa?") thuộc các bước sau của Giai đoạn 3.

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

Dòng cho tin lượt bài của giáo viên (`templates/grading/*/budget-waiting.md`, ngôn ngữ theo `language.staff`; tin lượt bài
làm ở bước sau):

```
Chưa chấm được vì hết ngân sách tháng: Đỗ Đức Minh, Lê An.
```
```
Not graded yet because this month's budget is used up: Đỗ Đức Minh, Lê An.
```

Cảnh báo cho BQL (mỗi ngày một lần khi có bài chờ ngân sách): "Chấm bài tạm dừng: hết ngân sách AI tháng" / "Grading
paused: the month's AI budget is used up", kèm số bài đang chờ và cách xử lý.

## Duyệt

Chấm xong chỉ là nháp. Giáo viên duyệt cả lượt của lớp ở bước sau (kế hoạch Giai đoạn 3, Task 7); không bài nào về học sinh
khi chưa được duyệt.

## Chế độ

Bắt đầu ở "nháp" (shadow); cao nhất là "cần duyệt" (confirm): trong Giai đoạn 3 giáo viên duyệt mọi lượt bài.

- **Tắt**: không ghi bài vào hàng chờ, không chấm.
- **Nháp** và **cần duyệt**: chấm như trên (bài chấm là dữ liệu nội bộ). Ở nháp, câu nhắn học sinh gửi lại ảnh chỉ là bản
  nháp, không tới Zalo.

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
| `commentVoice` | teacher | Giọng nhận xét: `teacher` (giáo viên lớp nói với em, "cô/em"; Vinh chuyển lời) hay `persona` (giọng của Vinh). Giáo viên duyệt đúng từng chữ (Q-13). |

Phần ngân sách AI của chấm bài là cài đặt `ai.featureMonthlyUsd` (chỉ Tri sửa).
