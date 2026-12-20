# Nhắc học viên nộp bài / Homework nudges (nudges)

## Mục đích

Trong tuần, bạn nào còn bài sắp đến hạn mà Vinh chưa nhận được gì thì được nhắc riêng, một tin, nêu đúng bài còn thiếu và
hạn nộp (đốc thúc học sinh làm bài trong tuần). Thầy cô nhờ Vinh nhắc cả lớp, nhắc một bạn, hoặc tạm dừng nhắc một bạn
đang ốm, đi xa.

## Ai dùng

- **Học viên và phụ huynh**: nhận tin nhắc trong nhóm riêng của gia đình (chỉ nhóm đã được người xác nhận đúng học viên).
- **GV, TA của lớp, chuyên môn, ban quản lý**: nhờ nhắc cả lớp. **GV, TA của lớp, ban quản lý**: nhắc một bạn trong nhóm
  riêng của bạn đó, tạm dừng hay bỏ tạm dừng nhắc cho một bạn.
- **GV của lớp**: duyệt danh sách nhắc của mỗi đợt khi tính năng ở chế độ "cần duyệt".

## Khi nào chạy

- **Đợt nhắc** (việc `tick` mỗi phút): tối thứ 3 và thứ 5 lúc 19:00 (đến 21:00), chiều thứ 7 lúc 17:00 (đến 20:00). Mỗi
  bạn còn bài đến hạn trong `withinDays` (3) ngày mà Vinh chưa nhận được gì (không có bài nộp, không có điểm của bài đó)
  nhận một tin. Mỗi đợt chạy một lần dù máy khởi động lại; máy tắt quá giờ đóng thì đợt đó bỏ, không nhắc muộn, và tin
  buổi sáng ghi lại.
- Một bài không nhắc một bạn hai lần trong `repeatHours` (48) giờ, dù tin trước là của đợt nhắc hay của lệnh nhắc cả lớp.
- Không nhắc: bạn đang tạm dừng nhắc (thầy cô tạm dừng, hoặc gia đình báo nghỉ, báo lý do: 48 giờ, tính năng "Chuyển tin
  gia đình cho thầy cô"); bạn chưa có đúng một nhóm riêng được xác nhận; bạn đã gửi ảnh mà Vinh chưa xếp được vào bài nào
  (Vinh không chắc bạn thiếu gì nên không nói); loại bài Vinh không nhận được (cài đặt `kinds`, mặc định không nhắc bài
  kiểm tra).
- Khi thầy cô gõ lệnh hoặc nói tự nhiên (bên dưới).

## Theo quy định nào

- Quy trình trợ giảng 3, Điều 11.2: nhắc nhở, đốc thúc HS làm bài trong tuần.
- Quy trình trợ giảng 5, Điều 14.2: thứ 7 nhắc HS hạn cuối nộp bài (nhóm chính do tính năng "Nhắc hạn nộp bài và buổi
  học" đăng; đợt 17:00 thứ 7 ở đây nhắc riêng từng bạn còn thiếu).
- Thiết kế `docs/archive/2026-12-18-feature-architecture.md` §4.3, §4.4 (chỉ các loại bài bot nhận được); kịch bản
  `docs/design/2026-12-20-vinh-scenarios.md` §3, §8.C.

## Lệnh

| Lệnh (tiếng Việt / English) | Ai, ở đâu | Làm gì |
|---|---|---|
| `nhắc lớp B2.2 nộp bài`, `nhắc B2.2 nộp K12` / `remind B2.2 to hand in`, `remind B2.2 about K12` | GV, TA của lớp, chuyên môn, BQL; nhóm nhân viên, nhóm điều khiển (hoặc nói tự nhiên: "Vinh nhắc lớp B2.2 nộp bài giúp chị") | Vinh gửi bản đọc lại qua tin nhắn riêng: nhắn nhóm lớp những bài nào (không nêu tên ai), nhắc riêng mấy bạn và tên các bạn, bạn nào không nhắc và vì sao, giờ gửi. Trả lời "ok" / "đúng" ở đó thì gửi. Mỗi lớp một lần một ngày; trong giờ im lặng (mặc định 23:30–06:00) thì tin chờ đến hết giờ im lặng và Vinh nói rõ giờ. |
| `nhắc bạn nộp bài` / `remind him to hand in` | GV, TA của lớp, BQL; trong nhóm riêng của học viên, có gọi Vinh | Nhắc ngay bạn của nhóm đó các bài còn thiếu (không nêu tên bạn khác), mỗi ngày một lần. Thầy cô đã nhờ thì Vinh nhắc cả khi bạn đang tạm dừng hay vừa được nhắc. Chỉ gõ lệnh, AI không chọn công cụ này (xem "Có thể sai ở đâu"). |
| `tạm dừng nhắc Minh lớp B2.2 đến 27/12` / `pause nudges for Minh in B2.2 until 27/12` | GV, TA của lớp, BQL (hoặc nói tự nhiên: "Tuần này Minh ốm, đừng nhắc bạn") | Tạm dừng nhắc đến hết ngày đó (bỏ trống: đến hết chủ nhật tuần này; tối đa 60 ngày). Bảng tiến độ thứ 6 ghi "–" thay vì ❌. Tạm dừng dài hơn đang chạy thì giữ nguyên. |
| `bỏ tạm dừng nhắc Minh lớp B2.2` / `resume nudges for Minh in B2.2` | GV, TA của lớp, BQL | Nhắc lại như thường. |

Tên học viên được so với danh sách lớp; tên không rõ thì Vinh hỏi lại, không đoán. Không lệnh nào được đoán khi gõ sai
(lệnh nào cũng gửi hoặc thay đổi).

## Tin nhắn mẫu

Tin nhắc riêng, trong nhóm riêng của gia đình (`nudge`, theo `language.family`, mặc định tiếng Việt):

- vi: `{{name}} ơi, em còn thiếu {{missing}} nhé. Làm xong em chụp bài gửi vào nhóm này nha.`
  Ví dụ: "Hiền ơi, em còn thiếu K12 (hạn thứ 5, 24/12) nhé. Làm xong em chụp bài gửi vào nhóm này nha."
- en: `{{name}}, you still have to hand in {{missing}}. When it is done, send a photo of it to this group.`

Một bài có gia hạn thì ghi "(được gia hạn đến …)" / "(extended to …)"; hai bài cùng loại thì ghi tên bài.

Tin nhắc cả lớp, trong nhóm chính (`class-reminder`, không nêu tên ai):

- vi: `Nhắc các con lớp {{classId}}: các bài còn hạn nộp` / danh sách "- K12 (hạn thứ 5, 24/12)" / `Bạn nào chưa nộp thì nộp trước hạn nhé.`
- en: `A reminder for class {{classId}}: homework still due` / the list / `If you have not handed it in yet, please do so before the deadline.`

Câu đọc lại và trả lời cho thầy cô (theo `language.staff`), ví dụ: "Nhắn nhóm lớp B2.2 nhắc hạn nộp: K12 (hạn thứ 5,
24/12) (không nêu tên ai); nhắc riêng 1 bạn chưa nộp: Phạm Minh Hiền; không nhắc Trần Thu Hà (đang tạm dừng nhắc); Đỗ Đức
Minh (đã được nhắc trong 48 giờ qua). Đúng không ạ?" / "Post in B2.2's class group a reminder of what is due: … Is that
right?". Sau khi gửi: "Đã nhắn nhóm lớp B2.2 và nhắc riêng 1 bạn: Phạm Minh Hiền." (trong giờ im lặng thêm "Đang giờ im lặng nên
tin đi lúc 06:00 23/12.").

## Duyệt

- Lệnh nhắc cả lớp: người gõ duyệt bản đọc lại của chính mình (mã `#A…`, tin nhắn riêng, trả lời "ok"/"đúng"), ở mọi
  chế độ trừ nháp. Hết hạn sau thời hạn duyệt chung (24 giờ). Khi duyệt, Vinh kiểm tra lại: bài đã nộp, bạn mới tạm dừng
  hay vừa được nhắc thì bỏ.
- Đợt nhắc: ở chế độ "cần duyệt", GV của lớp duyệt danh sách các bạn được nhắc; duyệt muộn thì Vinh vẫn kiểm tra lại trước
  khi gửi.
- Duyệt trong giờ im lặng (ví dụ GV trả lời "ok" lúc 23:45): tin nhắc riêng không xếp hàng sẵn mà được Vinh giữ lại; hết giờ
  im lặng Vinh kiểm tra lại lần nữa rồi mới gửi, chỉ nêu những bài vẫn còn thiếu. Bạn nộp bài lúc 23:50, vừa được tạm dừng
  nhắc, hay không còn nhóm riêng được xác nhận thì không nhận gì. Tin giữ lại mà máy tắt quá 6 giờ sau giờ gửi thì bỏ.
- Mỗi tin nhắc riêng có hạn chót là hạn nộp sớm nhất của các bài nó nêu: còn nằm trong hàng đợi lúc đó (dừng gửi, Zalo
  gián đoạn) thì không gửi nữa, không bao giờ nhắc một bài đã quá hạn.
- Tạm dừng, bỏ tạm dừng: ở chế độ "cần duyệt", GV của lớp duyệt.

## Chế độ

Bắt đầu ở "nháp" (shadow): tin nhắc chỉ là bản nháp trên Bảng điều khiển, không gì tới nhóm; lệnh nhắc cả lớp trả lời
"(Chế độ thử: …)"; tạm dừng không đổi gì. "Cần duyệt" (confirm): như trên phần Duyệt. "Tự động" (auto): đợt nhắc gửi
thẳng; lệnh nhắc cả lớp vẫn đọc lại cho người gõ. Bản nháp không bao giờ chặn một tin nhắc thật sau khi bật.

## Có thể sai ở đâu

- Lớp không có đúng một nhóm chính: lệnh nhắc cả lớp chỉ nhắc riêng từng bạn và nói rõ trong bản đọc lại.
- Bạn không có đúng một nhóm riêng được xác nhận: không nhắc, bản đọc lại ghi tên bạn đó.
- Ảnh bài chưa xếp được vào bài nào: bạn đó không được nhắc cho đến khi ảnh được xếp (tránh đòi bài đã nộp).
- Điểm gõ tay (`scores.enter`) cũng tính là đã nhận bài đó.
- "Nhắc bạn nộp bài" chỉ chạy khi gõ: vai trò GV, TA gắn với một lớp, còn câu nói không nêu lớp, nên phần lõi chưa cho AI
  chọn công cụ này (cần lõi cho phép lấy lớp từ nhóm đang nói).

## Tắt

Đặt chế độ của "nudges" về "tắt" ở mục Tính năng của Bảng điều khiển. Không còn đợt nhắc và lệnh nhắc; tạm dừng đã đặt vẫn
được lưu (tính năng khác vẫn đọc).

## Cài đặt

Phạm vi `nudges` (ghi đè được theo lớp; mặc định trong `packs/linglot/config/defaults.yaml`):

| Khóa | Mặc định | Ý nghĩa | Sửa trên trang |
|---|---|---|---|
| `rounds` | thứ 3 19:00–21:00, thứ 5 19:00–21:00, thứ 7 17:00–20:00 | Các đợt nhắc trong tuần: thứ, giờ bắt đầu, giờ đóng | không (Tri) |
| `withinDays` | 3 | Nhắc các bài đến hạn trong bao nhiêu ngày tới | có |
| `repeatHours` | 48 | Không nhắc lại cùng một bài cho một bạn trong bao nhiêu giờ | có |
| `kinds.<loại>` | mọi loại bật, trừ `test` | Loại bài Vinh nhận được và được nhắc (workbook, k12, shadowing, summary, notebook, supplementary, test) | có |
