# Thống kê bài tập tuần / Weekly homework stats (weekly-stats)

## Mục đích

Sáng thứ 2 Vinh thay trợ giảng soạn bảng THỐNG KÊ BÀI TẬP của tuần trước (điểm Workbook, mức K12 theo Điều 16, Shadowing,
Tóm tắt, Vở ghi), kèm dòng tuyên dương và nhắc nhở, gửi giáo viên của lớp duyệt, rồi đăng lên nhóm chính trước 12:00, nhắn
khen riêng các bạn đạt K12 Rất tốt và ghi vào tab THỐNG KÊ của bảng tính lớp. Tối Chủ nhật Vinh khoá tuần: bài nộp sau đó
tính cho tuần sau.

## Ai dùng

- **GV của lớp**: nhận bản thống kê qua tin nhắn riêng lúc 08:00 thứ 2 (mã `#A…`), trả lời "ok" để đăng hoặc sửa từng ô.
  Lớp chưa có GV trong hồ sơ thì ban quản lý duyệt ở phòng điều khiển.
- **Học sinh và phụ huynh**: đọc bảng trong nhóm chính; bạn đạt K12 Rất tốt nhận một tin khen trong nhóm riêng của gia đình
  (chỉ nhóm riêng đã được người xác nhận).
- **Ban quản lý**: 11:45 quyết định khi GV chưa duyệt; nhận cảnh báo khi thống kê không được đăng; hỏi `stats.status`.
- **TA người, GV**: nếu tự đăng bảng thống kê trong nhóm chính sáng thứ 2 thì Vinh không đăng nữa (chữ "thống kê" kèm ít
  nhất hai dòng điểm của hai học viên có trong danh sách lớp, một dòng với lớp 1-1; tin chỉ nhắc tới thống kê như "đã gửi
  thống kê rồi", hay bảng có tên không thuộc lớp, không tính). Vinh ghi lại ai đã đăng, và ban quản lý nhận cảnh báo một lần.

## Khi nào chạy

Mỗi phút Vinh xem việc đến giờ (việc `tick`). Mỗi bước chạy một lần mỗi lớp mỗi tuần, kể cả khi máy khởi động lại; quá giờ
đóng thì bỏ, không chạy muộn, và bản tin sáng ghi lại.

- **Chủ nhật 21:00** (`weekClosesAt`): khoá tuần (`week.closed`); tuần đã đăng kế hoạch chuyển sang "đã đóng". Bài nộp từ
  giờ này tính cho tuần sau (dịch vụ bài nộp đọc cùng cài đặt này).
- **Thứ 2, 08:00** (`draftAt`): soạn bảng từ dữ liệu, gửi GV duyệt. Chỉ lớp có bài hoặc điểm của tuần trước.
- **11:00** (`reminderAt`): GV chưa duyệt thì nhắc, kèm mã `#A…`.
- **11:45** (`bqlAt`): hỏi ban quản lý có đăng bản hiện tại không ("ok" là đăng ngay; không trả lời là không đăng).
- **12:00** (`deadline`): quá giờ này không đăng gì nữa, kể cả khi GV trả lời "ok" lúc 12:00:30. Chưa đăng thì báo ban quản
  lý; GV đã được hỏi đúng giờ mà không duyệt thì ghi một sự việc (Điều 19 b) cho GV, không ghi số tiền.

**Bảng:** một dòng mỗi học viên đang học, theo thứ tự danh sách lớp; một cột cho mỗi loại bài tuần đó có (bài được giao hoặc
có điểm), trong các loại bật ở `kinds`. Mỗi ô:

- có điểm: Workbook, Shadowing, Tóm tắt ghi số (9.5); K12 ghi mức và số câu ("Rất tốt (20/20)"); Vở ghi ghi mức hoặc nhận
  xét. Điểm người nhập (GV, TA) được ưu tiên hơn điểm Vinh đọc từ ảnh;
- "đã nộp, chưa có điểm": Vinh đã nhận bài mà chưa có điểm;
- "chưa nộp": có bài đến hạn trước hết thứ 7 mà chưa nhận;
- "–": bạn đang tạm dừng nhắc hoặc được gia hạn quá thứ 7.

**Tuyên dương**: bạn đạt K12 Rất tốt (kèm số câu nếu có) và bạn có Vở ghi Rất tốt. **Nhắc nhở**: bạn còn bài chưa nộp, K12
Chưa đạt, hoặc Vở ghi có nhận xét khác Đầy đủ / Rất tốt. Bạn tạm dừng không bị nhắc.

**Chỉ GV thấy**: dấu * ở Vở ghi là đề xuất "Đầy đủ" của Vinh (đã nhận ảnh vở; Điều 16.3 chỉ nhận xét trường hợp đặc biệt,
GV sửa nếu cần); ảnh kết quả K12 / Shadowing Vinh chưa đọc được điểm.

**Người đã đăng trước:** sáng thứ 2 trước 12:00, một người trong ban của lớp viết trong nhóm chính một tin có chữ "thống kê"
(không phải "thống kê tạm thời"), "weekly stats" hoặc "homework stats" → Vinh không đăng, không nhắc, không hỏi ban quản lý,
không ghi sự việc; bản đang chờ duyệt mà được duyệt cũng không đăng.

## Theo quy định nào

- Quy trình trợ giảng 7; Điều 14.4: thứ Hai muộn nhất 12h00 gửi bảng thống kê bài tập tuần lên nhóm chính, kèm nhận xét
  (tuyên dương, nhắc nhở) theo Điều 16.
- Điều 16.1 (mức K12; nhắn riêng HS và PH bạn đạt Rất tốt), 16.2 (điểm Shadowing), 16.3 (vở ghi chỉ nhận xét trường hợp đặc
  biệt).
- Quy trình trợ giảng 8: cập nhật sheet Thống kê bài tập.
- Điều 19 b: sự việc cho GV khi thống kê không được duyệt và đăng đúng hạn.
- Thiết kế `docs/archive/2026-12-18-feature-architecture.md` §2.3 (cột, điểm ghi dạng số), §4.5; kịch bản
  `docs/design/2026-12-20-vinh-scenarios.md` §3 ("ok" / "sửa K12 của An thành Hoàn thành"), §6 ("Cô Lan tuần này duyệt thống
  kê chưa?", "Duyệt thống kê B2.2 luôn").

## Lệnh

| Lệnh | Ai | Làm gì |
|---|---|---|
| `sửa <bài> của <tên> lớp <lớp> thành <giá trị>` (`stats.correct`) / `change <name>'s <homework> in <class> to <value>` | GV của lớp, ban quản lý | Sửa một ô của bản đang chờ duyệt; Vinh gửi bản mới để duyệt lại, lời duyệt bản cũ không còn tác dụng. Tối đa 3 lần sửa, lần thứ 4 thì không sửa và báo ban quản lý. Dùng ở nhóm giáo viên hoặc phòng điều khiển. |
| `thống kê <lớp> đăng chưa` (`stats.status`) / `were the <class> stats posted` | ban quản lý, chuyên môn (mọi lớp); GV, TA (lớp mình) | Chỉ đọc: đã đăng lúc nào và ai duyệt, đang chờ duyệt (mã, lần sửa), hay không đăng. |

`<bài>`: Workbook, K12, Shadowing, Tóm tắt, Vở ghi. `<giá trị>`: điểm (9.5 hoặc 9,5; Workbook đến 10, Shadowing và Tóm tắt
đến 100), mức K12 (Rất tốt, Hoàn thành, Đạt, Chưa đạt) hoặc số câu "18/20" (mức tính theo Điều 16.1), nhận xét vở ghi (Đầy
đủ, Rất tốt, hoặc nhận xét ngắn như "Cẩu thả"), hoặc "chưa nộp". `<tên>`: họ tên, hoặc tên gọi nếu lớp chỉ có một bạn tên đó.

**Trong tin nhắn riêng với Vinh** (nơi có câu hỏi duyệt), GV sửa không cần tên lớp: trả lời vào tin duyệt hoặc ghi kèm mã,
ví dụ "#A4 sửa K12 của An thành Hoàn thành" (Vinh đọc trong vòng một phút), hoặc chỉ gõ "sửa K12 của An thành Hoàn thành".
GV có hai lớp đang chờ thì ghi mã lớp ở đầu: "B2.2: sửa …". Gõ kèm "lớp B2.2" trong tin nhắn riêng thì là lệnh lớp, Vinh
nhắc dùng nhóm giáo viên như mọi lệnh lớp khác.

## Tin nhắn mẫu

Trong nhóm chính (`post`, theo `language.family`):

- vi:
  ```
  THỐNG KÊ BÀI TẬP TUẦN 21/12–27/12 LỚP B2.2
  1. Phạm Minh Hiền: Workbook chưa nộp · K12 chưa nộp · Vở ghi chưa nộp
  2. Lê An: Workbook 9.5 · K12 Rất tốt (20/20) · Vở ghi Đầy đủ
  3. Trần Thu Hà: Workbook – · K12 – · Vở ghi –
  Tuyên dương: Lê An (K12 20/20). Các bạn làm rất tốt!
  Nhắc nhở: Phạm Minh Hiền (chưa nộp Workbook, K12, Vở ghi). Các bạn chú ý bổ sung và cố gắng hơn ở tuần này nhé.
  Cảm ơn các bạn và quý phụ huynh đã đồng hành cùng lớp!
  ```
- en: `HOMEWORK STATS FOR THE WEEK 21/12–27/12, CLASS B2.2` / the same lines (levels in English: Excellent, Complete, Pass,
  Not yet passed) / `Well done: …. Excellent work!` / `Reminders: …. Please catch up and keep trying this week.` / `Thank
  you, students and parents, for working with the class!`

Lời khen trong nhóm riêng của gia đình (`praise`): "Chúc mừng An! Tuần 21/12–27/12 em đã hoàn thành rất tốt bài K12, đúng
20/20 câu. Em cố gắng giữ vững phong độ nhé!" Số câu lấy từ điểm đã lưu; không có số (GV sửa thành mức) thì bỏ phần "đúng …
câu". / "Congratulations, An! In the week 21/12–27/12 you did excellently on K12, with 20/20 correct. Keep it up!"

Câu hỏi duyệt cho GV (`approval`, theo `language.staff`): "Thống kê bài tập tuần 21/12–27/12 lớp B2.2: em đăng bản dưới đây
vào nhóm chính và nhắn khen riêng 1 bạn đạt K12 Rất tốt trong nhóm của gia đình nhé?", bảng (có dấu *), "Cần anh/chị xem:"
và cách sửa, hạn duyệt. Bản sửa ghi "(bản sửa, lần 2)" và "Đã sửa: K12 của Lê An: Hoàn thành (17/20) → Rất tốt".

Nhắc 11:00 (`reminder`), câu hỏi ban quản lý 11:45 (`bql-decision`): xem `packs/linglot/templates/weekly-stats/`.

## Duyệt

- "Cần duyệt": GV duyệt qua tin nhắn riêng ("ok" hoặc "#A… ok"); Vinh đăng ngay và báo kết quả qua tin nhắn riêng; lời
  khen riêng đi sau khi bảng đã gửi xong vào nhóm chính. Duyệt
  bản cũ sau khi đã sửa: không có tác dụng, Vinh nhắc duyệt bản mới nhất. 11:45 ban quản lý duyệt bản hiện tại ở phòng điều
  khiển; GV sửa sau khi ban quản lý được hỏi thì ban quản lý được hỏi lại về bản mới. Từ 12:00 không lời duyệt nào đăng được.
- Ô đã sửa được lưu thành điểm của GV khi bản đó được đăng (không lưu khi chưa đăng).
- Nháp: không hỏi ai.

## Chế độ

Bắt đầu ở "nháp" (shadow): bài đăng, lời khen và khối THỐNG KÊ chỉ là bản nháp; không hỏi GV, không nhắc, không hỏi ban quản
lý, không ghi sự việc. Lệnh sửa ở chế độ nháp chỉ trả lời sẽ sửa gì. Chuyển sang "cần duyệt" trước 11:45 thứ 2 thì bản nháp
sáng đó được gửi GV duyệt thật. **Mức cao nhất là "cần duyệt" (`maxMode: confirm`)** cho đến khi trả lời F-13 và chạy đúng
bốn tuần liền.

## Có thể sai ở đâu

- Lớp không có đúng một nhóm chính: không soạn, không hỏi, ban quản lý nhận cảnh báo.
- Tin đăng còn nằm trong hàng đợi sau 12:00 (máy hoặc Zalo gián đoạn, "dừng gửi"): huỷ, không gửi, ban quản lý được báo.
  Lời khen cho gia đình và việc ghi nhận "tuần này đã đăng thống kê" (sự kiện `stats.posted`, để trả lời phụ huynh hỏi điểm)
  chỉ diễn ra sau khi hàng đợi xác nhận bảng đã thật sự gửi vào nhóm chính, một lần; bảng bị huỷ thì không có lời khen nào
  và tuần đó không được tính là đã đăng, nên phụ huynh không được báo điểm lớp chưa thấy.
- Gia đình chưa có nhóm riêng được xác nhận: bạn đó không nhận lời khen (bảng vẫn tuyên dương).
- Một tuần có hai bài cùng loại: ô ghi điểm của bài sau cùng.
- Một tin trong nhóm chính bị coi nhầm là bảng thống kê người đăng: Vinh dừng, nhưng ban quản lý nhận cảnh báo ngay kèm tên
  người đăng, để đăng bằng tay nếu cần.
- Bảng tính lớp chưa có liên kết hoặc không có tab THỐNG KÊ: không ghi, nhật ký ghi lý do; điểm ghi dạng số (định dạng
  "0.0#") nên Sheets không biến 9.5 thành ngày.
- GV gõ lệnh sửa trong tin nhắn riêng mà không kèm mã: Vinh vẫn sửa, nhưng có thể trả lời thêm danh sách lệnh gần giống
  (giới hạn của phần nhận lệnh chung); trả lời vào tin duyệt hoặc ghi kèm mã thì không.

## Tắt

Đặt chế độ của "weekly-stats" về "tắt" ở mục Tính năng của Bảng điều khiển. Không còn khoá tuần, bản thống kê, lời khen;
bài nộp vẫn tính tuần theo giờ `weekClosesAt`.

## Cài đặt

Phạm vi `weekly-stats` (ghi đè được theo lớp; mặc định trong `packs/linglot/config/defaults.yaml`):

| Khóa | Mặc định | Ý nghĩa | Sửa trên trang |
|---|---|---|---|
| `weekClosesAt` | 21:00 | Giờ khoá tuần tối Chủ nhật | có |
| `draftAt` | 08:00 | Giờ gửi GV bản thống kê thứ 2 | có |
| `reminderAt` | 11:00 | Giờ nhắc GV | có |
| `bqlAt` | 11:45 | Giờ hỏi ban quản lý | có |
| `deadline` | 12:00 | Sau giờ này không đăng nữa | có |
| `kinds.<loại>` | mọi loại bật | Cột trong bảng (workbook, k12, shadowing, summary, notebook) | có |
| `praise` | bật | Nhắn khen riêng bạn đạt K12 Rất tốt | có |
