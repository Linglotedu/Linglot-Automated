# Dùng Linglot hằng ngày

*English: [Using Linglot every day](../guides/daily-use.md)*

Hướng dẫn này nói cô dùng bot mỗi ngày thế nào: xem Bảng điều khiển, ra lệnh trong nhóm điều hành, đọc tin buổi sáng, trả lời các mã #G và #A, và xem bản nháp.

Tên người, tên lớp trong các ví dụ dưới đây là tên bịa.

**Hai thứ tiếng.** Mọi tin bot gửi vào nhóm điều hành, nhóm thử nghiệm, cho nhân viên, cùng cảnh báo Telegram và e-mail, có tiếng Việt trước, một dòng trống, rồi tiếng Anh, trong cùng một tin. Tin cho học viên và phụ huynh chỉ có tiếng Việt. Muốn đổi, xem phần **Ngôn ngữ** ở "Trang Cài đặt" bên dưới. Các ví dụ trong hướng dẫn này là tin như bot gửi với cài đặt mặc định.

## Mở Bảng điều khiển

Bấm đúp biểu tượng **Bảng điều khiển Linglot** trên màn hình nền. Trang mở trong trình duyệt, chỉ mở được trên chính máy cài bot.

Trên cùng là thanh menu xanh với năm nút: **Trạng thái**, **Zalo**, **Tính năng**, **Cài đặt**, **Bảo trì**. Góc trên bên phải có ba chữ **Tiếng Việt · English · Song ngữ** để chọn ngôn ngữ của trang:

- **Song ngữ** (mặc định): mỗi chữ tiếng Việt có tiếng Anh nhỏ hơn, màu xám, ở ngay dưới.
- **Tiếng Việt**: chỉ tiếng Việt.
- **English**: chỉ tiếng Anh.

Mỗi trình duyệt nhớ lựa chọn của mình; đổi ở đây không đổi gì của bot.

Nếu trình duyệt báo "Cần mã truy cập. Mở Bảng điều khiển bằng biểu tượng trên màn hình nền.", cô đóng trang và mở lại bằng biểu tượng (đừng gõ địa chỉ bằng tay).

## Trang Trạng thái

Đây là trang đầu tiên. Dòng chữ đậm trên cùng tóm tắt:

- "Mọi thứ đang chạy tốt."
- "Mọi thứ chạy, có 1 điều cần chú ý."
- "Có 1 việc cần xử lý."

Bên dưới, phần **Cần xử lý** chỉ hiện khi có việc: mỗi việc một khung lớn, việc đỏ lên trước. Phần **Đang chạy tốt** là danh sách gọn, mỗi việc một dòng. Mỗi khung hay dòng có dấu ở đầu:

- ✔ (xanh lá): tốt.
- ⚠ (vàng): cần chú ý.
- ✖ (đỏ): lỗi, cần xử lý.
- – (xám): chỉ để biết.

Các mục gồm: Zalo (đã kết nối chưa), AI (đã có khóa chưa), Báo động Telegram, Google (chưa dùng ở giai đoạn này), Hàng đợi (bao nhiêu tin chờ gửi, bao nhiêu bản nháp), Tin gửi gần nhất, Sao lưu, Phiên bản. Mỗi khung trong **Cần xử lý** có dòng **"Việc cần làm: …"** và thường có nút ghi tên trang cần mở (ví dụ "Mở Cài đặt", "Mở Bảo trì") để đi thẳng tới đó.

Phần **Đang chờ** cho biết bot đang chờ hay sắp làm gì: các mã #A chưa ai duyệt, các đợt gửi hàng loạt đang chạy (đã tới bao nhiêu nhóm), và dòng "Đang dừng gửi" nếu ai đó đã gõ "dừng gửi"; không có gì thì ghi "Không có việc gì đang chờ…". Tin giữ tới sáng thì xem bằng lệnh "Trạng thái" trong nhóm điều hành.

Cuối trang là bảng **Nhóm cần xác nhận**: các nhóm Zalo bot đoán được loại và lớp nhưng chưa ai xác nhận.

<!-- ảnh: trang Trạng thái (thêm khi cài trên máy thật, Task 33) -->

![Trang Trạng thái: việc cần xử lý ở trên, việc đang chạy tốt ở dưới](../images/dashboard-status.png)

## Trang Tính năng và bản nháp

Mỗi tính năng là một khung: tên ("Sổ nhóm Zalo", "Phòng điều khiển", "Bảo trì tự động"), một dòng nói tính năng làm gì, mức hiện tại, và bốn nút:

- **tắt**: không làm gì cả.
- **nháp**: chỉ soạn nháp để mình xem, không gửi gì lên Zalo.
- **cần duyệt**: soạn xong, hỏi ban quản lý duyệt rồi mới gửi.
- **tự động**: tự làm và tự gửi, không hỏi lại.

Nút đang dùng có chữ "(đang dùng)". Tính năng chỉ gửi cho ban quản lý (nhóm điều hành, nhóm thử nghiệm, tin nhắn cho ban quản lý, báo động Telegram) bắt đầu ở mức **tự động**. Tính năng gửi cho phụ huynh, học viên hay nhân viên bắt đầu ở mức **nháp**: những tính năng này nên đi lần lượt, nháp, rồi cần duyệt, rồi tự động.

Để đổi mức:

1. Bấm nút mức muốn chuyển trong khung của tính năng đó.
2. Nếu chọn **tự động**, trang hỏi lại "Chuyển … sang tự động?". Bấm **Đồng ý, chuyển sang tự động**, hoặc **Không, quay lại**.
3. Trang báo "Đã chuyển “…” sang mức …."

**Bản nháp.** Dưới mỗi khung có dòng "… bản nháp (hiện 5 mới nhất)". Bấm vào dòng đó để mở bảng: **Lúc**, **Nhóm**, **Nội dung nháp**. Đây là những gì bot *sẽ* gửi nếu đang ở mức tự động. Cô đọc nháp mỗi ngày trong tuần đầu: nếu nháp đúng nhiều ngày liền thì mới bật lên.

<!-- ảnh: trang Tính năng (thêm khi cài trên máy thật, Task 33) -->

Mới cài, "Phòng điều khiển", "Sổ nhóm Zalo" và "Bảo trì tự động" ở mức **tự động**, vì chúng chỉ gửi cho ban quản lý: cô gõ "trạng thái" trong nhóm điều hành thì bot trả lời ngay. Gửi thông báo vẫn cần ban quản lý duyệt (#A), trong giai đoạn thử chỉ gửi vào nhóm thử nghiệm, và chờ hết giờ im lặng. Tính năng gửi cho phụ huynh, học viên hay nhân viên thì bắt đầu ở mức **nháp**.

![Trang Tính năng](../images/dashboard-features.png)

## Trang Cài đặt: sửa một cài đặt

Phần **Nâng cao** (cuối trang Cài đặt), dòng gập **Sửa cài đặt** liệt kê các cài đặt cô được xem, mỗi nhóm một dòng gập (ví dụ "Phòng điều khiển", "Hàng đợi gửi tin", "Tự cập nhật", "Ngôn ngữ"). Mỗi dòng trong bảng có: tên cài đặt (ví dụ "Giờ gửi tin buổi sáng vào nhóm điều hành"), ô giá trị và nút **Lưu**, và giá trị mặc định.

Có ba loại dòng:

- Dòng thường (giờ gửi tin, giờ tự cập nhật, số ngày giữ dữ liệu, ngôn ngữ tin nhắn…): cô sửa rồi bấm **Lưu**.
- Dòng giới hạn gửi tin và giờ im lặng: ngoài ô giá trị còn ô "Gõ chữ THAY DOI (hoặc CHANGE) để xác nhận". Đây là giới hạn giữ cho tài khoản Zalo an toàn: chỉ đổi khi Tri đồng ý.
- Dòng ghi "Chỉ xem: nhờ Tri đổi." (ví dụ lưu nội dung tin của phụ huynh, nơi gửi thông báo, nhà cung cấp AI): cô chỉ xem, nhờ Tri đổi.

1. Bấm vào dòng gập của nhóm để mở bảng.
2. Sửa ô giá trị. Giờ thì chọn giờ và phút; bật/tắt thì chọn **bật** hoặc **tắt**. Với dòng giới hạn, gõ thêm `THAY DOI` (hoặc `CHANGE`) vào ô xác nhận.
3. Bấm **Lưu** ở đúng dòng đó.
4. Trang báo "Đã lưu …" và cài đặt có hiệu lực ngay. Nếu giá trị sai, trang báo đỏ "… không hợp lệ …" và không lưu gì.

Cài đặt đã sửa hiện ở phần **Cài đặt đã chỉnh riêng**, có nút **Đặt lại** để quay về mặc định. Với giới hạn gửi tin và giờ im lặng, nút **Đặt lại** cũng cần gõ `THAY DOI` (hoặc `CHANGE`). Dòng ghi "Mục này Tri đổi." thì không có nút: Tri đặt lại giúp. Mỗi lần sửa hay đặt lại được ghi ở **Lịch sử thay đổi cài đặt** (lúc nào, giá trị trước và sau). Không chắc thì hỏi Tri trước khi đổi.

### Ngôn ngữ tin nhắn

Dòng gập **Ngôn ngữ** có ba dòng, mỗi dòng cho một nhóm người đọc:

- tin gửi vào nhóm điều hành, nhóm thử nghiệm, Telegram và e-mail (mặc định **Song ngữ**);
- tin gửi cho nhân viên (mặc định **Song ngữ**);
- tin gửi cho học viên và phụ huynh (mặc định **Tiếng Việt**).

Mỗi dòng chọn được **Tiếng Việt**, **Tiếng Anh** hoặc **Song ngữ (tiếng Việt trước, tiếng Anh sau)**. Bấm **Lưu** ở dòng đó; tin gửi sau đó theo ngôn ngữ mới. Lời của chính cô (ví dụ nội dung một thông báo) luôn được gửi đúng như cô gõ, không dịch.

## Ra lệnh cho Vinh trong nhóm điều hành

Tài khoản Zalo "Linglot" dùng chung với anh Vinh: phần tự động trả lời thay Vinh, xưng "em" như Vinh (phụ huynh và học sinh không đọc hướng dẫn này). Trong hướng dẫn, "tài khoản" là phần tự động đó.

Nhóm điều hành là nhóm Zalo đã chọn ở trang Cài đặt (ô "Nhóm điều khiển"). Lệnh cũng dùng được trong nhóm thử nghiệm, hoặc nhắn riêng cho tài khoản Linglot. Chỉ người là **ban quản lý** mới dùng được. Gõ có dấu hay không dấu, chữ hoa hay thường đều được, và mỗi lệnh có cả cách gõ tiếng Anh (bảng bên dưới).

Ở nhóm khác, bot không trả lời lệnh.

| Việc | Gõ tiếng Việt | Gõ tiếng Anh |
|---|---|---|
| Xem tình hình bot | `Trạng thái` hoặc `Tình hình bot` | `Status` hoặc `Bot status` |
| Xem bot đã gửi gì | `Đã gửi gì hôm nay` (thêm `lớp B1.7` nếu muốn) | `What was sent today` (thêm `class B1.7`) |
| Xem chi phí AI tháng này | `Chi phí AI tháng này` | `AI spending this month` |
| Gửi thông báo | `Gửi các nhóm B1.7, B2.2: nội dung` | `Send to groups B1.7, B2.2: message` |
| Bỏ tin đang giữ | `Hủy tin giữ` | `Cancel held` |
| Dừng ngay mọi tin bot đang gửi | `Dừng gửi` | `Stop sending` |
| Cho bot gửi lại sau khi dừng | `Tiếp tục gửi` | `Resume sending` |
| Xem bot làm được gì | `Hướng dẫn` hoặc `Giúp` | `Help` |
| Đọc lại danh sách nhóm | `Đồng bộ nhóm` | `Sync groups` |
| Xem nhóm đang chờ xác nhận | `Nhóm chưa khớp` | `Unmatched groups` |

### Gõ sai một chút cũng được

Lệnh gõ đúng thì tài khoản luôn làm, dù cô có gọi Vinh hay không. Khi cô **gọi Vinh** (bắt đầu bằng "Vinh …" hoặc "Linglot …", gắn thẻ @Linglot, hoặc nhắn riêng), tài khoản còn hiểu lệnh gõ thiếu dấu, sai một chữ trong từ dài, đảo hai từ, hay khi bàn phím còn để Telex/VNI (ví dụ `Linglot trangj thais` hoặc `Linglot tra5ng tha1i` vẫn là "Trạng thái"):

- Lệnh chỉ để **xem** (trạng thái, đã gửi gì, hướng dẫn, nhóm chưa khớp): nếu cô gõ đủ cả lệnh và bot chắc chắn thì làm luôn.
- Nếu bot chưa chắc, bot hỏi lại, ví dụ cô gõ `Linglot tình hình`:

  ```
  Ý cô là “Trạng thái”? Trả lời 'đúng'.

  Did you mean “Status”? Reply 'correct'.
  ```

  Cô trả lời `đúng` (hay `dạ đúng`, `đúng rồi`; tiếng Anh: `correct`) trong vòng 10 phút thì bot làm. Chỉ người đã gõ lệnh mới trả lời được câu hỏi đó. Đừng trả lời "ok" hay "yes": hai chữ đó dành cho việc duyệt (#A). Tin chỉ có "dạ", "vâng", "cô ơi" hay biểu tượng cảm xúc thì câu hỏi vẫn còn; còn tin nói điều khác (ví dụ "không", "thôi", một lệnh khác) thì câu hỏi đóng lại. Khi câu hỏi đã đóng mà cô gọi bot trả lời "đúng", bot báo "Câu hỏi “Ý cô là…?” đã đóng. Cô gõ lại lệnh nhé." Khi đang có một việc chờ cô duyệt trong nhóm, bot không hỏi lại mà chỉ nhắc cách gõ đúng.
- Lệnh **gửi tin, hủy tin, hay đổi gì đó** thì bot không bao giờ tự làm khi phải đoán. Bot chỉ nhắc cách gõ đúng, ví dụ cô gõ `Linglot huy tin giuu`:

  ```
  Ý cô là “Hủy tin giữ”? Lệnh này cần gõ đúng mẫu, ví dụ:
  hủy tin giữ

  Did you mean “Cancel held”? This command must be typed exactly, for example:
  cancel held
  ```

- Nếu cô gọi bot ("Linglot …") mà bot không hiểu, bot gợi ý 2–3 lệnh gần nhất kèm ví dụ.

Tin không gọi Vinh mà không phải đúng một lệnh (chuyện trò trong nhóm, kể cả câu gần giống lệnh như "tình hình") thì không có trả lời gõ sai; phần AI bên dưới chỉ trả lời khi đó rõ ràng là một lệnh.

### Viết tự nhiên cũng được

Không nhớ lệnh thì cô cứ viết như nói với Vinh, có dấu hay không dấu, tiếng Việt hay tiếng Anh. Tài khoản dùng AI (loại nhanh, rẻ) để hiểu cô muốn lệnh nào, rồi làm đúng như khi cô gõ lệnh đó. Ví dụ:

| Cô viết | Được hiểu là |
|---|---|
| `Vinh ơi hôm nay gửi mấy tin rồi` | Đã gửi gì hôm nay |
| `vinh oi may chay on k` | Trạng thái |
| `cô nhờ Vinh check giúp tình hình nhé` | Trạng thái |
| `@Linglot nhắn lớp B1.7 với B2.2 là Mai cả lớp nghỉ học nhé` | Gửi các nhóm B1.7, B2.2: Mai cả lớp nghỉ học nhé |
| `Vinh tạm dừng hết đi` | Dừng gửi |
| `how's everything running?` (nhắn riêng) | Status |

Lệnh gõ đúng mẫu vẫn chạy ngay, không cần AI. AI chỉ được hỏi khi tin không khớp lệnh nào.

**Lệnh chỉ để xem** (trạng thái, đã gửi gì, hướng dẫn, nhóm chưa khớp): nếu AI chắc chắn (từ 0,85) thì làm luôn; chắc vừa vừa (0,6 đến 0,85) thì hỏi lại "Ý cô là “Trạng thái”? Trả lời 'đúng'."

**Lệnh gửi tin, hủy, dừng, đổi gì đó thì không bao giờ tự làm.** Tài khoản đọc lại đúng lệnh nó hiểu rồi chờ cô xác nhận:

```
Cô muốn:
gửi các nhóm B1.7, B2.2: Mai cả lớp nghỉ học nhé
Trả lời 'đúng' để làm.
```

Chỉ khi chính người đã viết trả lời `đúng` (hoặc `dạ đúng`, `đúng rồi`, `correct`; còn "phải", "chính xác" thì không tính) trong 10 phút thì lệnh mới chạy, và chạy y như lệnh gõ tay: gửi thông báo vẫn cần duyệt mã #A, giai đoạn thử vẫn chỉ gửi vào nhóm thử nghiệm. Người khác trả lời "đúng" thì không có gì xảy ra. Nội dung cần gửi luôn được lấy nguyên văn từ chữ cô viết, không sửa, không dịch; nếu AI không cắt được đúng nguyên văn, tài khoản chỉ nhắc cách gõ lệnh.

**Ai được gọi là gọi Vinh.** Tin gắn thẻ @Linglot, tin trả lời tin của Vinh, tin nhắn riêng, hoặc tin có tên "Vinh" hay "Linglot" ở bất kỳ chỗ nào. Vì Vinh cũng là tên thành phố, AI xét xem tin có đang nói với Vinh không: "Vinh hôm nay mưa to quá" hay "lớp ở Vinh hay online" thì tài khoản im lặng. Trong nhóm điều hành, tin không gọi ai mà rõ ràng là một lệnh chỉ để xem (ví dụ "hôm nay gửi mấy tin rồi em") cũng được trả lời; lệnh gửi, hủy, dừng thì phải gắn thẻ hoặc gọi tên Vinh; chuyện trò bình thường thì im lặng. Tên gọi theo cài đặt persona: đổi tên thì tên cũ không còn là cách gọi. Chữ "bot" không còn là cách gọi.

**Không hiểu thì sao.** Nếu cô gắn thẻ hay nhắn riêng mà tài khoản không hiểu, nó gợi ý 2–3 lệnh gần nhất (chỉ hỏi lại một lần). Khi không có AI (chưa có khoá, hết ngân sách AI, AI lỗi hay chậm quá 10 giây), mọi thứ vẫn chạy như trước: chỉ lệnh gõ đúng hoặc gần đúng. Muốn tắt hẳn phần AI này: **Cài đặt**, "Hiểu lệnh viết tự nhiên (dùng AI)".

**Khi Vinh tự nhắn.** Vinh thật cũng dùng tài khoản này trên điện thoại. Trong 10 phút sau khi Vinh tự gõ một tin trong một nhóm hay cuộc trò chuyện, phần tự động không trả lời ở đó (Vinh đang lo); riêng lệnh chỉ để xem trong nhóm điều hành vẫn được trả lời.

**"Em là bot à?"** Nếu có người hỏi thật lòng mình đang nói chuyện với máy hay người, phần tự động không trả lời. Nó im lặng và gửi cảnh báo (Telegram, tin buổi sáng): "Có người hỏi có phải tin tự động không. Nhờ anh Vinh trả lời trực tiếp: <tên nhóm>." để Vinh tự trả lời. Hỏi "em là ai" thì vẫn được trả lời như Vinh.

**Cách tài khoản xưng hô.** Tài khoản nói như Vinh: xưng "em" và ký tên Vinh, không bao giờ tự gọi là "bot". Đổi tên hay cách xưng ở **Cài đặt**, mục "persona": tên ("Tên người mà tài khoản Zalo trả lời thay") và cách xưng hô theo người đọc: với nhân viên ("Tự xưng với nhân viên và ban quản lý", mặc định "em"; "Gọi nhân viên là", mặc định "anh/chị"), với phụ huynh ("em" / "anh/chị") và với học viên ("anh" / "em"). Cách gọi riêng từng nhân viên (ví dụ "cô") do Tri đặt. Trong lúc tài khoản chuẩn bị trả lời người vừa gọi, Zalo hiện "đang soạn tin…".

### Hỏi tình hình bot

Cô gõ:

```
Trạng thái
```

Bot trả lời (ví dụ):

```
Máy chạy bình thường (phiên bản 2026.12.20-57).
Zalo: đã kết nối (Linglot).
Hàng đợi: 0 tin chờ gửi, 3 tin nháp.
Hôm nay đã gửi 5 tin.
Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm.

System is running normally (version 2026.12.20-57).
Zalo: connected (Linglot).
Queue: 0 message(s) waiting, 3 draft(s).
Sent today: 5 message(s).
Trial phase: messages go to the test group only.
```

"Tình hình bot", "Status" hay "Bot status" cũng được.

Khi có việc đang chờ, bot thêm từng dòng, ví dụ "Đang chờ duyệt: #A3.", "Đang giữ 1 tin gửi hàng loạt tới sáng: 2 nhóm, gửi lúc 06:00 22/12.", "Đang gửi hàng loạt: 3/10 nhóm đã nhận." và "Đang dừng gửi (từ 14:05 21/12)…". Không có dòng nào nghĩa là không có gì đang chờ.

### Hỏi bot đã gửi gì hôm nay

Cô gõ `Đã gửi gì hôm nay`. Tài khoản trả lời:

```
Hôm nay (21/12) em đã gửi 14 tin:
- trả lời lệnh: 9 tin
- xin duyệt: 5 tin

Today (21/12) I sent 14 messages:
- command replies: 9 messages
- approval requests: 5 messages
```

Muốn xem một lớp, cô gõ `Đã gửi gì hôm nay lớp B1.7`. Bot chỉ đếm số tin, không chép lại nội dung.

### Nhờ bot gửi thông báo tới nhiều nhóm

Cô gõ "Gửi các nhóm" (hoặc "Send to groups"), tên các lớp, dấu hai chấm, rồi nội dung:

```
Gửi các nhóm B1.7, B2.2: Mai cả lớp nghỉ học.
```

Cũng có thể ghi "tất cả nhóm chính" (hoặc "all main groups") hay "thử nghiệm" (hoặc "test group") thay cho tên lớp. Nội dung được gửi đúng như cô gõ, không dịch.

1. Tài khoản trả lời "Em đã đưa bản xem trước vào nhóm điều hành, chờ duyệt (#A1)." (kèm câu tiếng Anh bên dưới).
2. Trong nhóm điều hành, bot gửi bản xem trước:

   ```
   Xem trước tin gửi tới 2 nhóm:
   - B1.7 NHÓM CHÍNH
   - B2.2 NHÓM CHÍNH
   Nội dung:
   Mai cả lớp nghỉ học.

   Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm, nên dù được duyệt tin này cũng chưa được gửi đi.
   Trả lời "ok" kèm mã dưới đây để gửi, hoặc "không" để hủy.
   #A1

   Preview of the message to 2 group(s):
   - B1.7 NHÓM CHÍNH
   - B2.2 NHÓM CHÍNH
   Message:
   Mai cả lớp nghỉ học.

   Trial phase: messages go to the test group only, so even if approved this message will not be sent.
   Reply "ok" with the code below to send it, or "no" to cancel.
   #A1
   ```

3. Một người ban quản lý duyệt (xem "Trả lời mã #A" bên dưới).
4. Bot gửi lần lượt từng nhóm, mỗi nhóm cách nhau 15 đến 40 giây, và báo tiến độ nhiều nhất hai lần, ví dụ "Đã xử lý 2/4 nhóm, đang gửi tiếp." rồi "Gửi xong: 4/4 nhóm đã nhận tin." (mỗi tin kèm câu tiếng Anh).

**Giai đoạn thử.** Hiện nay bot chỉ được gửi vào nhóm thử nghiệm. Gửi tới nhóm lớp thì bản xem trước vẫn hiện đủ, nhưng khi duyệt bot trả lời "Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm. Tin này chưa được gửi đi." Muốn thử thật, cô gõ `Gửi các nhóm thử nghiệm: Chiều nay bot thử gửi tin.`

**Gần tối.** Từ 23:30 đến 06:00 bot không gửi vào nhóm có phụ huynh và học sinh. Nếu duyệt muộn, bot báo "Bây giờ không kịp gửi xong trước 23:30 nên em giữ tin đã duyệt, sẽ bắt đầu gửi lúc 06:00. Gõ "hủy tin giữ" nếu không muốn gửi nữa." Muốn bỏ, cô gõ `Hủy tin giữ`; bot trả lời "Đã hủy 1 tin đang giữ."

Nội dung đã xem trước thì không sửa được. Muốn đổi chữ, cô trả lời "không" để hủy rồi gõ lệnh mới.

**Dừng khẩn cấp.** Lỡ duyệt nhầm, hoặc thấy bot gửi gì không đúng, cô gõ `Dừng gửi` (không cần duyệt). Bot dừng ngay đợt gửi hàng loạt đang chạy và giữ lại mọi tin khác, chỉ còn gửi vào nhóm điều hành và nhắn riêng cho ban quản lý. Bot trả lời, ví dụ, "Đã dừng gửi: em không gửi tin nào nữa, trừ vào nhóm điều hành. - Đợt gửi hàng loạt đã dừng: 3/10 nhóm đã nhận tin." Đợt đã dừng thì không chạy lại; muốn gửi tiếp cho các nhóm còn lại, cô gõ lệnh mới. Khi đang dừng, "Trạng thái" có dòng "Đang dừng gửi (từ 14:05 21/12)…" và lệnh "Gửi các nhóm" bị từ chối. Muốn bot gửi lại, cô gõ `Tiếp tục gửi`; bot xin duyệt bằng mã #A, và chỉ gửi lại sau khi ban quản lý duyệt. Những tin đã giữ trong lúc dừng sẽ được gửi đi khi đó.

### Xem bot làm được gì

Cô gõ `Hướng dẫn` (hoặc "Giúp", "Help"), hay hỏi tự nhiên "Vinh ơi em làm được gì?". Vinh liệt kê những việc **chính
người hỏi** làm được ở chỗ đó (tối đa 6 việc, mỗi việc một dòng kèm ví dụ), ví dụ:

```
Em giúp cô được những việc này:
- Trạng thái: “trạng thái”
- Đã gửi gì hôm nay: “đã gửi gì hôm nay”
- Gửi các nhóm: “gửi các nhóm B1.7: nội dung”
…
Cô hỏi “hướng dẫn Trạng thái” để em chỉ chi tiết nhé. Viết tự nhiên cũng được ạ.
```

Hỏi về một việc (`hướng dẫn dừng gửi`, "làm sao để gửi thông báo cho cả lớp?"), Vinh trả lời việc đó làm gì, cách gõ
đúng, một ví dụ viết tự nhiên, sau đó thế nào (đọc lại chờ "đúng", mã #A cần ban quản lý duyệt) và dùng được ở đâu.
Giáo viên, trợ giảng và nhân viên khác cũng hỏi được; mỗi người chỉ thấy việc mình làm được. Tính năng mới thêm sau
tự hiện trong hướng dẫn.

### Người không phải ban quản lý

Nếu một người không có quyền gõ lệnh trong nhóm điều hành (và gọi Vinh), Vinh trả lời đúng một câu (kèm tiếng Anh):
"Dạ việc này em cần anh chị quản lý giao mới làm được ạ. Anh/chị nhắn anh chị quản lý giúp em nhé." Trong nhóm lớp và
nhóm phụ huynh, Vinh không trả lời ai không có quyền. Quyền xét theo tài khoản Zalo, không theo tên hiển thị: ai đổi
tên thành "Thu Hà" cũng không có quyền gì. Muốn cho người đó quyền, cô vào **Cài đặt**, phần **Người và vai trò**.
Phần này cũng liệt kê người còn quyền ban quản lý mà đã rời nhóm điều khiển (ghi "không còn trong nhóm điều khiển"):
bỏ dấu rồi bấm **Lưu vai trò** để lấy lại quyền. Rời nhóm Zalo không tự mất quyền.

### Vinh cư xử thế nào

Chi tiết: [cách Vinh cư xử](../design/2026-12-19-vinh-conduct.md) (tiếng Anh).

- **Ban quản lý ra lệnh ở đâu cũng được**: nhóm điều hành, nhắn riêng, kể cả nhóm lớp hay nhóm phụ huynh. Trong nhóm
  có phụ huynh, Vinh vẫn làm, nhưng không đọc lại lệnh, không đưa mã #A và không nói chuyện nội bộ trước mặt phụ
  huynh: chi tiết (kết quả, hay câu đọc lại chờ "đúng") Vinh nhắn riêng cho cô. Khi Vinh được phép nói trong nhóm đó,
  Vinh chỉ nói một câu "Dạ vâng ạ, em nhắn cô chi tiết nhé."
- **Giáo viên, trợ giảng, nhân viên**: ra lệnh trong nhóm điều hành (hoặc nhóm nhân viên cho việc của lớp mình). Hỏi
  xem thông tin thì nhắn riêng cũng được. Việc thay đổi hay gửi đi mà nhắn riêng hoặc gõ trong nhóm lớp thì Vinh nhắc
  nhẹ: "Dạ anh/chị nhắn việc này trong nhóm chung giúp em nhé, để mọi người cùng nắm ạ."
- **Phụ huynh và học viên**: tin của họ không phải lệnh. Tin về học phí, hoàn tiền, khiếu nại hay lời lẽ nặng trong
  nhóm phụ huynh: Vinh không trả lời và báo để một người trả lời trực tiếp. Mã #A/#G không bao giờ hiện trong nhóm
  phụ huynh.
- **Công tắc cho Vinh trả lời phụ huynh** (giai đoạn 2): mục Cài đặt, "Cho Vinh trả lời phụ huynh và học viên trong
  nhóm chính, nhóm riêng và nhóm 1-1", mặc định tắt, gõ THAY DOI để đổi. Chỉ bật khi các câu trả lời nháp đã ổn. Khi
  bật: trong nhóm riêng đã xác nhận, câu hỏi phụ huynh không gắn thẻ Vinh trả lời sau 10 phút nếu chưa thầy cô nào
  trả lời (mục "qa", đổi được số phút); tin về học phí, quy định (đổi lớp, bảo lưu) hay lời lẽ nặng ngay sau khi Vinh
  vừa trả lời thì Vinh nói một câu "Dạ em đã báo cô phụ trách liên hệ anh/chị ngay ạ." rồi để người trả lời. Tắt
  công tắc là Vinh im lặng lại ngay trong mọi nhóm phụ huynh.
- **Giọng nói**: với nhân viên thân thiện, dễ chịu; với phụ huynh lịch sự, chuyên nghiệp; với học viên nghiêm nhưng
  thỉnh thoảng trêu nhẹ, không bao giờ chê điểm hay điểm yếu trước người khác.

### Trò chuyện với Vinh

Gọi tên Vinh, gắn thẻ @Linglot hay nhắn riêng để chào, cảm ơn, hỏi thăm ("cảm ơn Vinh nhé", "Vinh đang làm gì đấy?"):
Vinh đáp lại một hai câu ngắn, tự nhiên, như một nhân viên bận rộn (lúc nào cũng đang dở việc của trung tâm, "ăn tính
sau"). Nhân viên nói chuyện với nhau trong nhóm điều hành mà không gọi Vinh thì Vinh không xen vào.

- Hỏi việc cần thông tin (lịch học, học phí, điểm, bài tập, ngày nghỉ) mà không có lệnh nào trả lời: Vinh chỉ nói "Dạ
  để em kiểm tra rồi báo lại anh/chị ạ" và báo trong nhóm điều hành để một người trả lời. Vinh không bao giờ tự bịa
  thông tin hay hứa hẹn (hoàn tiền, đổi lịch, cho nghỉ).
- Vinh không trò chuyện khi: người thật đã nhắn trong cuộc trò chuyện đó trong 10 phút qua, đang "dừng gửi", giờ im
  lặng với phụ huynh, hay AI không dùng được. Mỗi nhóm nhiều nhất một câu mỗi 2 phút và 20 câu mỗi ngày.
- Hiện Vinh chỉ trò chuyện trong nhóm điều hành, nhóm thử và tin nhắn riêng của nhân viên; nhóm lớp và nhóm phụ huynh
  sẽ bật cùng các tính năng cho phụ huynh.
- Tắt hay chỉnh: **Cài đặt**, phần **chat** ("Vinh trò chuyện xã giao", thời gian giữa hai câu, số câu mỗi ngày, độ
  dài tối đa).

## Trả lời mã #A (duyệt)

Mỗi việc cần duyệt có một mã như **#A1**, **#A2**. Trong nhóm, cô duyệt bằng một trong ba cách:

1. Gõ mã kèm chữ ok: `#A1 ok`
2. Bấm trả lời (trích dẫn) đúng tin xem trước rồi gõ `ok`.
3. Thả biểu tượng 👍 vào chính tin xem trước. Cách này chỉ dành cho một người khác trong ban quản lý: 👍 của người gõ lệnh không tính, và 👍 vào tin khác (ví dụ tin "chờ duyệt (#A1)") cũng không tính. Khi đó bot nhắc một lần cách duyệt đúng.

Bot trả lời "Đã duyệt #A1." (và "#A1 approved.") rồi bắt đầu làm.

- Chữ dùng để duyệt: ok, oke, okay, yes, approve, đồng ý, duyệt, chuẩn, 👍.
- Chữ dùng để từ chối: không, no, reject, từ chối, hủy, cancel. Ví dụ `#A1 không`. Bot trả lời "#A1 đã bị từ chối."
- Tên bot, lời gọi @Linglot và các tiếng lễ phép quanh chữ duyệt không sao: `@Linglot #A1 ok ạ`, `dạ #A1 đồng ý`, `#A1 ok nhé cô` đều là duyệt.
- Câu khác, ví dụ "#A1 ok nhưng đổi giờ", "#A1 ok à" hay "#A1 yess", **không** phải là duyệt: chữ duyệt phải đúng y như danh sách trên. Bot trả lời "Chưa duyệt #A1. Gõ '#A1 ok' để duyệt hoặc '#A1 không' để từ chối."
- Chỉ gõ "ok" trống không trong nhóm thì bot không biết cô duyệt việc nào, nên phải kèm mã hoặc trích dẫn.
- Sau 24 giờ không ai duyệt, bot báo "#A1 đã hết hạn, chưa có gì được gửi."
- Duyệt sau khi đã hết hạn (kể cả trễ vài giây) thì không được tính: bot trả lời "#A1 đã hết hạn lúc … nên câu trả lời này không được tính; chưa có gì được gửi hay thay đổi." và nhắc gõ lại lệnh nếu vẫn cần.
- Chỉ trả lời mã #A trong nhóm nhận bản xem trước (thường là nhóm điều hành) hoặc nhắn riêng cho bot. Gõ mã ở nhóm khác, ví dụ nhóm lớp, thì bot không làm gì và không trả lời ở đó.

## Trả lời mã #G (xác nhận nhóm)

Mỗi ngày lúc 18:00, nếu có nhóm Zalo bot chưa chắc là của ai, bot gửi một tin vào nhóm điều hành, tối đa 10 mục:

```
Linglot cần xác nhận 2 nhóm:
#G7 nhóm "B2.2. Minh Hiền" → Phạm Minh Hiền (B2.2)? Trả lời #G7 đúng / #G7 sai / #G7 là <tên>
#G8 nhóm "B2.2. Mi An" chưa khớp bạn nào trong lớp B2.2. Trả lời #G8 là <tên>

Linglot needs 2 group(s) confirmed:
#G7 group "B2.2. Minh Hiền" → Phạm Minh Hiền (B2.2)? Reply #G7 correct / #G7 wrong / #G7 is <name>
#G8 group "B2.2. Mi An" matches no student in class B2.2. Reply #G8 is <name>
```

Cô trả lời từng mã, mỗi câu một dòng hoặc mỗi câu một tin, bằng tiếng Việt hay tiếng Anh:

- `#G7 đúng` (hoặc `#G7 correct`): đúng là nhóm riêng của bạn đó. Bot trả lời "Đã ghi nhận #G7: nhóm "B2.2. Minh Hiền" là của Phạm Minh Hiền (B2.2)."
- `#G7 sai` (hoặc `wrong`): không phải bạn đó.
- `#G8 là Trần Mi An` (hoặc `#G8 is Trần Mi An`): chỉ đúng tên bạn học sinh.
- `#G8 không phải nhóm riêng` (hoặc `not a private group`): nhóm này không phải nhóm riêng của học sinh nào.
- Bạn rời lớp: `#G10 giữ` / `keep` hoặc `#G10 đóng` / `close` (đóng thì bot sẽ không gửi gì vào nhóm đó).
- Nhóm đổi tên sang lớp khác: `#G11 đúng` (bạn chuyển lớp) hoặc `#G11 sai` (giữ lớp cũ).

Bot không gửi gì cho gia đình qua một nhóm riêng khi chưa có người xác nhận nhóm đó.

Muốn xem lại các nhóm đang chờ, cô gõ `Nhóm chưa khớp`. Muốn bot đọc lại danh sách nhóm Zalo ngay, gõ `Đồng bộ nhóm`; bot trả lời ví dụ "Đã đồng bộ 40 nhóm: 1 nhóm mới, 0 nhóm đổi tên, 0 nhóm bot không còn trong." (kèm câu tiếng Anh).

Nếu "Sổ nhóm Zalo" bị chuyển xuống mức nháp, các câu trả lời #G chưa có tác dụng.

## Đọc tin buổi sáng

Mỗi sáng 07:30 bot gửi một tin vào nhóm điều hành, ví dụ:

```
Tin buổi sáng của Linglot, 21/12
Máy chạy bình thường; Zalo đã kết nối.
Hôm qua đã gửi 12 tin.
Tin nháp hôm qua: 30
- sổ nhóm Zalo: 30 tin
Có 3 nhóm chưa có người xác nhận.
Cảnh báo từ lần trước:
- Đồng hồ máy tính bị lệch
Thành viên mới trong phòng điều khiển (chưa được cấp quyền):
- Cô Lan

Linglot morning message, 21/12
System is running normally; Zalo connected.
Sent yesterday: 12 message(s).
Drafts yesterday: 30
- group registry: 30 messages
3 group(s) still need someone to confirm them.
Alerts since last time:
- The computer's clock is wrong
New members in the control room (no rights given yet):
- Cô Lan
```

Cách đọc:

- **Máy / Zalo**: máy có chạy bình thường không, Zalo có kết nối không.
- **Hôm qua đã gửi**: tổng số tin thật đã gửi.
- **Tin nháp hôm qua**: những gì bot đã soạn nhưng chưa gửi, theo từng tính năng. Xem chi tiết ở trang **Tính năng**.
- **Nhóm chưa có người xác nhận**: trả lời các mã #G lúc 18:00.
- **Cảnh báo từ lần trước**: việc đã xảy ra từ tin sáng hôm trước (bot dừng, một việc định kỳ bị bỏ qua…). Dòng bắt đầu bằng "Nghiêm trọng:" là sự cố lớn đã báo Tri qua Telegram; nếu Tri chưa nhắn gì, cô báo Tri. Xem chi tiết ở **Bảo trì**, phần "Lỗi và cảnh báo gần đây".
- **Thành viên mới trong phòng điều khiển**: người mới vào nhóm điều hành, chưa có quyền. Nếu họ là ban quản lý, cô cấp quyền ở **Cài đặt**.

Dù nhiều việc đến đâu cũng chỉ có một tin buổi sáng. Nếu "Phòng điều khiển" bị chuyển xuống mức nháp, tin buổi sáng cũng chỉ là bản nháp.

## Giai đoạn 1: nhịp tuần

Giai đoạn 1 thêm sáu tính năng cho nhịp một tuần của mỗi lớp. Cả sáu mới cài đều ở mức **nháp**, và bot không bao giờ tự chuyển mức (cô bấm trên trang **Tính năng**, như phần trên). Tên và lớp trong ví dụ là tên bịa.

| Tính năng (tên trên trang Tính năng) | Làm gì |
|---|---|
| **Lịch học các lớp** | Giữ lịch học của từng lớp: giờ học, ngày bắt đầu, buổi nghỉ, GV, TA, link phòng học, bảng tính. Mỗi đêm lập sẵn các buổi học 14 ngày tới. Chỉ giữ dữ liệu, không gửi gì ra ngoài. |
| **Nhân viên và chuyên môn** | Giữ ai là chuyên môn của trình độ nào, ai là nhân viên, giờ làm của từng người; mỗi sáng 08:00 ghi ai chưa nhận được tin nhắn riêng của bot. Chỉ giữ dữ liệu. |
| **Theo dõi việc của giáo viên** | Gần giờ học mà chưa có link phòng học trong nhóm chính thì nhắn riêng GV (15 phút trước) và báo ban quản lý (5 phút trước); sau buổi học nhắn GV nếu chưa có báo cáo buổi học, hoặc báo cáo còn thiếu; sáng hôm sau hỏi GV có muốn bot điền giúp bảng tính lớp không. |
| **Kế hoạch tuần** | Thứ 5 hỏi GV bài bổ trợ, thứ 7 soạn kế hoạch tuần và xin GV duyệt, sáng Chủ nhật đăng vào nhóm chính (trước 10:00). |
| **Nhắc hạn nộp bài và buổi học** | Chiều thứ 7 nhắc hạn nộp bài trong nhóm chính; với lớp mới (4 tuần đầu) nhắc lịch học tối hôm trước và 1 tiếng trước giờ học. |
| **Họp chuyên môn thứ 3** | Ban quản lý gõ một câu để triệu tập họp 21h30 tối thứ 3; bot đăng thông báo, nhắc hai lần, ghi lời xin phép và ghi ai vắng, ai muộn (chỉ ghi sự việc, không có số tiền). |

Mỗi tính năng có mô tả đầy đủ trong thư mục `docs/features/` (cho Tri và trợ lý). Các mức dùng như ở phần "Trang Tính năng và bản nháp": **tắt**, **nháp** (chỉ soạn để xem), **cần duyệt** (hỏi ban quản lý hay giáo viên rồi mới gửi), **tự động**. Riêng **Kế hoạch tuần** chỉ lên được tới **cần duyệt**: bài bổ trợ dạy kiến thức nên bao giờ cũng phải có GV duyệt.

### Nhập một lớp vào bot

Làm trong nhóm điều hành, bằng lệnh. Mỗi lệnh bot đưa một bản xem trước và ban quản lý trả lời "ok" kèm mã #A thì mới ghi (xem "Trả lời mã #A"); khi **Lịch học các lớp** còn ở mức nháp, bot chỉ cho xem trước và **không ghi gì**, nên trước hết phải chuyển hai tính năng **Lịch học các lớp** và **Nhân viên và chuyên môn** sang **cần duyệt**. Hai tính năng này chỉ giữ dữ liệu, không gửi gì ra Zalo, nên bật trước là an toàn.

Lệnh nào cũng gõ được có dấu hay không dấu, tiếng Việt hay tiếng Anh, gõ sai một chút bot vẫn hiểu hoặc hỏi lại. Lệnh làm thay đổi dữ liệu không bao giờ chạy theo đoán: gõ chưa đủ rõ thì bot đưa đúng mẫu để cô gõ lại. Với một lớp mới, cô gõ lần lượt:

1. Giờ học (lệnh này cũng tạo lớp): `B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau`
2. Ngày bắt đầu: `lớp B2.2 bắt đầu từ 4/1`
3. Giáo viên: `lớp B2.2 GV là cô Lan`
4. Trợ giảng: `lớp B2.2 TA là bot`
5. Link phòng học: `lớp B2.2 link phòng học https://zoom.us/j/…`
6. Bảng tính của lớp: `lớp B2.2 bảng tính <link bảng tính>`

Các lệnh khác về lịch:

- Xem lịch: `lịch lớp B2.2`
- Một buổi nghỉ: `B1.7 nghỉ thứ 5 tuần này`
- Một đợt nghỉ: `lớp B2.2 nghỉ từ 24/12 đến 31/12`

Về nhân viên:

- Chuyên môn của một trình độ: `chuyên môn B2 là cô Hạnh`; bỏ: `bỏ chuyên môn B2 cô Hạnh`
- Thêm hoặc bỏ nhân viên: `thêm nhân viên cô Lan`, `bỏ nhân viên cô Lan`
- Giờ làm: `giờ làm cô Lan 8h-21h`
- Xem danh sách: `danh sách nhân viên lớp B2.2`

Về họp chuyên môn thứ 3 (chỉ ban quản lý gõ):

- Triệu tập: `triệu tập họp thứ 3`
- Hủy: `hủy họp`
- Sau họp, ghi ai vắng, ai muộn: `họp: vắng Lan, Minh; muộn Hạnh`

Gõ lại lệnh vừa gõ thì không có gì đổi thêm; sai thì gõ lệnh đúng, bản mới thay bản cũ. Một lớp chưa có GV thì bot không soạn kế hoạch tuần cho lớp đó mà báo ban quản lý.

### Thứ tự bật các tính năng

Đi từng bước, mỗi bước đọc **bản nháp** (trang Tính năng, dưới khung của tính năng) vài ngày rồi mới sang bước sau:

1. **Lịch học các lớp** và **Nhân viên và chuyên môn**: lên **cần duyệt** trước, vì chúng chỉ giữ dữ liệu. Nhập các lớp như trên và dùng lệnh `lịch lớp B2.2` để kiểm tra.
2. **Theo dõi việc của giáo viên**: để **nháp** cả tuần, xem bot sẽ nhắn GV và báo ban quản lý lúc nào; đúng thì lên **cần duyệt**, rồi **tự động**.
3. **Kế hoạch tuần**: lên **cần duyệt** (mức cao nhất của tính năng này). Bài bổ trợ và kế hoạch luôn qua GV duyệt.
4. **Nhắc hạn nộp bài và buổi học**: **nháp** một tuần, rồi **cần duyệt** (ban quản lý duyệt từng tin nhắc), rồi **tự động**.
5. **Họp chuyên môn thứ 3**: cuối cùng, vì cần ban quản lý gõ lệnh triệu tập mỗi tuần.

Chưa có lớp nào được nhập thì các tính năng ở trên chưa có gì để làm, nên bật chúng trước cũng không gửi gì. Trong lúc mới bật, bot chỉ nhắn vào nhóm chính của một lớp khi lớp đó có **đúng một** nhóm chính; thiếu hay thừa thì bot không đăng gì vào lớp đó, và báo ban quản lý (mỗi lớp một lần mỗi ngày) rằng cần xử lý nhóm nào.

### Giáo viên duyệt kế hoạch tuần thế nào

Khi **Kế hoạch tuần** ở mức **cần duyệt**:

1. **Thứ 5, 20:00**: bot nhắn riêng GV hỏi tuần sau có bài bổ trợ không. GV gửi cho bot chữ, ảnh hoặc tệp bài bổ trợ, hoặc trả lời "không có". GV dạy hai lớp ghi tên lớp đầu tin ("B2.2: …").
2. **Thứ 7, 18:00**: bot soạn kế hoạch tuần và nhắn riêng GV xin duyệt (kèm mã #A).
3. GV trả lời **"ok"** (với mã #A của tin xin duyệt) thì kế hoạch được duyệt. Muốn sửa, GV nhắn chỗ cần sửa, ví dụ "đổi hạn K12 sang thứ 5"; bot soạn lại và xin duyệt một lần nữa (tối đa 3 lần sửa).
4. **Sáng Chủ nhật 08:00**: kế hoạch đã duyệt được đăng vào nhóm chính, kèm bài bổ trợ GV đã gửi. **Hạn cuối là 10:00**: "ok" đến sau 10:00 thì bot không đăng nữa (GV hoặc ban quản lý vẫn tự đăng được). GV chưa duyệt thì 09:00 bot nhắc, 09:30 hỏi ban quản lý có đăng bản kế hoạch không kèm bài bổ trợ không.

Nếu một người trong ban của lớp (GV, TA, ban quản lý) đã tự đăng "KẾ HOẠCH TUẦN" hay tự nhắc hạn nộp bài trong nhóm chính thì bot không đăng hay nhắc lại việc đó.

### Mỗi mức làm gì với tính năng giai đoạn 1

- **Nháp**: chỉ soạn, không gửi gì, không ghi gì vào bảng tính. Bản nháp hiện ở trang Tính năng. Riêng lệnh nhập lịch và nhân viên khi còn nháp chỉ cho xem trước, không ghi.
- **Cần duyệt**: bot hỏi người có quyền (ban quản lý ở phòng điều khiển, hoặc GV nhắn riêng với kế hoạch tuần) rồi mới gửi hay ghi.
- **Tự động**: bot tự làm đúng giờ. Việc đã quá giờ đóng (ví dụ bot tắt từ 16:59 đến 17:03 chiều thứ 7 cho nhắc hạn nộp bài) thì **bỏ, không làm muộn**; việc bị bỏ được nêu tên trong tin buổi sáng hôm sau ("Việc bị bỏ qua khi máy tắt:").

### Tắt một tính năng

Vào trang **Tính năng**, bấm **tắt** trong khung của tính năng đó; có hiệu lực ngay. Tin đã gửi không thu hồi được, nhưng tin chưa gửi thì thôi. Muốn dừng gấp mọi tin bot đang gửi: gõ `dừng gửi` trong nhóm điều hành. Dữ liệu lớp, lịch và nhân viên vẫn được giữ khi tắt.

## Giai đoạn 2: theo dõi bài và trò chuyện

Giai đoạn 2 cho Vinh nhận bài nộp, nhắc bài, gửi bảng tiến độ thứ 6 và thống kê thứ 2, và trả lời phụ huynh, học viên, thầy cô bằng lời nói tự nhiên, từ dữ liệu có thật. Cả tám tính năng mới cài đều ở mức **nháp**; bot không bao giờ tự chuyển mức. Tên và lớp trong ví dụ là tên bịa.

| Tính năng (tên trên trang Tính năng) | Làm gì |
|---|---|
| **Nhận bài nộp** | Ảnh bài học viên gửi vào nhóm riêng của gia đình thành bài đã nhận của đúng bài trong tuần; Vinh thả 👍 trên tin đầu tiên, không viết gì. Bài sau hạn tối thứ 7 được ghi là nộp muộn. |
| **Ghi điểm bài tập** | Đọc ảnh kết quả K12, Shadowing để lấy điểm; thầy cô gõ điểm khác (`Shadowing B2.2: Minh 95, An 80`). Điểm chỉ dùng cho thống kê thứ 2, gia đình chỉ thấy sau khi thống kê được đăng. |
| **Nhắc học viên nộp bài** | Tối thứ 3, thứ 5 (19:00) và chiều thứ 7 (17:00) nhắc riêng bạn còn thiếu bài sắp đến hạn, trong nhóm riêng của gia đình. Thầy cô nhờ "nhắc lớp B2.2 nộp bài" hay tạm dừng nhắc một bạn ốm. |
| **Bảng tiến độ nộp bài thứ 6** | 19:00 thứ 6 soạn bảng ✅/❌ của lớp (không có điểm), GV duyệt qua tin nhắn riêng rồi đăng vào nhóm chính. |
| **Thống kê bài tập tuần** | Đóng tuần 21:00 Chủ nhật; 08:00 thứ 2 gửi GV bản THỐNG KÊ để duyệt; duyệt xong đăng vào nhóm chính, nhắn khen riêng bạn K12 "Rất tốt", ghi số vào bảng tính lớp. Hạn đăng 12:00 thứ 2. |
| **Chuyển tin gia đình cho thầy cô** | Gia đình báo con nghỉ, báo lý do nộp muộn, xin gia hạn, nói con đã nộp: Vinh ghi lại, báo TA, GV của lớp và trả lời gia đình một câu. Câu hỏi Vinh không có dữ liệu thì Vinh hỏi thầy cô và gửi lại câu trả lời, giữ nguyên lời. Tin phụ huynh hỏi mà 2 giờ làm việc chưa ai trả lời thì nhắc thầy cô. |
| **Trả lời gia đình** | Trả lời phụ huynh, học viên những gì có dữ liệu: con còn thiếu bài gì, lịch học sắp tới, kế hoạch tuần, cách nộp bài, điểm trong thống kê đã đăng. |
| **Tình hình lớp và ghi chú trước buổi học** | Thầy cô hỏi "lớp mình tuần này thế nào?" về lớp của mình; chuyên môn và ban quản lý hỏi thêm "lớp nào đang chậm?" (xem mọi lớp cùng lúc chỉ dành cho chuyên môn và ban quản lý); 30 phút trước mỗi buổi học GV nhận ghi chú về lớp qua tin nhắn riêng; tin buổi sáng thêm mục bài nộp muộn kèm lý do gia đình báo. |

Mỗi tính năng có mô tả đầy đủ trong thư mục `docs/features/` (cho Tri và trợ lý).

### Trước khi bật

- **Xác nhận nhóm riêng của gia đình.** Vinh chỉ nhắn, thả cảm xúc và trả lời trong nhóm riêng mà một người đã xác nhận đúng lớp và đúng học viên (trả lời các mã #G lúc 18:00, xem "Trả lời mã #G"). Nhóm chưa xác nhận thì Vinh chỉ ghi bài để theo dõi, không nói gì.
- **Công tắc trả lời gia đình.** Mục Cài đặt, "Sửa cài đặt": "Cho Vinh trả lời phụ huynh và học viên trong nhóm chính, nhóm riêng và nhóm 1-1". Còn tắt thì Vinh không nói gì với gia đình, kể cả khi các tính năng đã bật. Đổi cài đặt này phải gõ THAY DOI.
- **Nhóm giáo viên.** Mặc định Vinh không trả lời trong nhóm giáo viên; thầy cô hỏi Vinh qua tin nhắn riêng. Muốn Vinh trả lời ngay trong nhóm giáo viên thì nhờ Tri (cài đặt của Tri).

### Thứ tự bật các tính năng

Đi từng bước, mỗi bước đọc **bản nháp** (trang Tính năng) vài ngày rồi mới sang bước sau:

1. **Nhận bài nộp** và **Ghi điểm bài tập**: **nháp** một tuần (xem Vinh sẽ thả 👍 cho tin nào, xếp ảnh vào bài nào), rồi **tự động**. Hai tính năng này không viết gì cho gia đình, chỉ thả 👍 (và một câu khi ảnh mờ quá).
2. **Tình hình lớp và ghi chú trước buổi học**: chỉ nói với thầy cô và ban quản lý, nên lên **tự động** sớm.
3. **Chuyển tin gia đình cho thầy cô** rồi **Trả lời gia đình**: bật công tắc trả lời gia đình trước, để **nháp** vài ngày và đọc các câu Vinh định trả lời; đúng thì lên **tự động**.
4. **Nhắc học viên nộp bài**: **nháp** một tuần, rồi **cần duyệt** (GV duyệt danh sách nhắc của mỗi đợt), rồi **tự động**.
5. **Bảng tiến độ nộp bài thứ 6** và **Thống kê bài tập tuần**: **nháp** một tuần rồi **cần duyệt**. Đây là mức cao nhất của hai tính năng này: tin đăng vào nhóm chính luôn có GV duyệt.

### Phụ huynh và học viên thấy gì

- **Khi nộp bài**: một 👍 trên tin ảnh, không có chữ. Ảnh không đọc được: "Ảnh bài vừa gửi em chưa xem rõ được. Em chụp lại rõ hơn (đủ sáng, thẳng trang) rồi gửi vào đây giúp anh nhé." Gửi nhầm bài vào nhóm lớp: cũng chỉ có 👍.
- **Tin nhắc riêng** (tối thứ 3, thứ 5, chiều thứ 7, trong nhóm riêng): "Hiền ơi, em còn thiếu K12 (hạn thứ 5, 24/12) nhé. Làm xong em chụp bài gửi vào nhóm này nha." Mỗi bài không nhắc lại trong 48 giờ; bạn đang tạm dừng nhắc hay gia đình vừa báo nghỉ, báo lý do (48 giờ) thì không nhắc.
- **Thứ 6 19:00** (sau khi GV duyệt), trong nhóm chính: bảng "Tiến độ nộp bài lớp B2.2, tuần 21/12–27/12" với ✅ đã nộp, ❌ chưa nộp, – tạm nghỉ hoặc được gia hạn; không có điểm.
- **Thứ 2** (sau khi GV duyệt, trước 12:00), trong nhóm chính: "THỐNG KÊ BÀI TẬP TUẦN …" với điểm và mức K12; bạn K12 "Rất tốt" nhận một tin khen riêng trong nhóm của gia đình, số liệu lấy từ dữ liệu.
- **Khi hỏi** trong nhóm riêng: câu hỏi Vinh trả lời được (con còn thiếu bài gì, lịch học, kế hoạch tuần, cách nộp bài, điểm đã đăng) có câu trả lời sau 10 phút nếu chưa có thầy cô trả lời trước; gắn thẻ Vinh thì trả lời ngay. Hỏi về một bạn khác: Vinh không nói gì về bạn đó (thông tin của từng bạn chỉ gửi trong nhóm riêng của gia đình bạn ấy). Hỏi trong nhóm lớp về riêng con mình: câu trả lời đi vào nhóm riêng của gia đình.
- **Khi báo** con ốm, lý do nộp muộn, xin gia hạn, nói con đã nộp: một câu "Dạ em đã ghi lại và báo thầy cô của lớp rồi ạ." (hay "em nhờ thầy cô kiểm tra lại ngay"). Vinh không bao giờ tự cho nghỉ, cho gia hạn hay tính bài đúng hạn: thầy cô quyết.
- **Học phí, đổi lớp, phàn nàn, lời nặng lời**: Vinh không trả lời nội dung. Trong nhóm riêng có một câu "Dạ em đã báo cô phụ trách liên hệ anh chị ngay ạ." (với phàn nàn chỉ khi Vinh vừa nói chuyện trong nhóm đó), ban quản lý nhận cảnh báo; trong nhóm lớp Vinh im lặng.
- **Ban đêm** (21:30–07:00) Vinh không tự nhắn gì; chỉ trả lời ngay một câu gia đình vừa hỏi.

### Giáo viên duyệt bảng thứ 6 và thống kê thứ 2 thế nào

Khi hai tính năng ở mức **cần duyệt**:

1. **Thứ 6, 19:00**: Vinh nhắn riêng GV bảng tiến độ kèm mã #A. GV trả lời **"ok"** (kèm mã) thì bảng được đăng ngay vào nhóm chính, với bài nộp thêm trong lúc chờ đã là ✅. Nếu TA hay GV đã tự đăng bảng trong nhóm chính thì Vinh không đăng nữa.
2. **Thứ 2, 08:00**: Vinh nhắn riêng GV bản THỐNG KÊ tuần trước (dấu * là đề xuất của Vinh cho vở ghi). GV trả lời **"ok"** thì đăng ngay. Muốn sửa: "sửa K12 của An thành Hoàn thành"; Vinh soạn lại và xin duyệt lần nữa (tối đa 3 lần sửa); mã duyệt của bản cũ không còn dùng được.
3. **11:00** chưa duyệt thì Vinh nhắc GV; **11:45** Vinh hỏi ban quản lý trong nhóm điều hành có đăng bản đó không; **12:00** là hạn: sau đó không ai duyệt được nữa, Vinh không đăng, và ghi một sự việc cho GV (Điều 19 b). Thầy cô vẫn tự đăng được.

Thầy cô hỏi Vinh bằng lời tự nhiên, qua tin nhắn riêng: "B2.2 ai chưa nộp workbook?", "Vinh nhắc lớp B2.2 nộp bài giúp chị", "Tuần này Minh ốm, đừng nhắc bạn", "Cho Minh nộp đến chủ nhật", "Phụ huynh nào đang chờ trả lời?", "Lớp mình tuần này thế nào?", "Hướng dẫn". Thầy cô dạy một lớp thì không cần nói tên lớp; dạy nhiều lớp thì nói rõ lớp ("Lớp B2.2 tuần này thế nào?"). Việc nào gửi tin hay thay đổi dữ liệu thì Vinh đọc lại và chờ "đúng". Chuyên môn hỏi qua tin nhắn riêng hoặc trong nhóm giáo viên: "Các lớp B2 tuần này nộp bài thế nào?". Ban quản lý hỏi trong nhóm điều hành: "Lớp nào đang chậm?", "Tuần này ổn không Vinh?", "Cô Lan tuần này duyệt thống kê chưa?".

### Mỗi mức làm gì với tính năng giai đoạn 2

- **Nháp**: chỉ soạn, không gì tới Zalo: không 👍, không tin cho gia đình, không ghi bảng tính. Bản nháp hiện ở trang Tính năng.
- **Cần duyệt**: tin vào nhóm chính chờ GV duyệt (bảng thứ 6, thống kê thứ 2, danh sách nhắc của mỗi đợt).
- **Tự động**: Vinh tự làm đúng giờ. Việc quá giờ đóng khi máy tắt thì **bỏ, không làm muộn**, và được nêu trong tin buổi sáng.

Muốn dừng ngay mọi tin cho gia đình: tắt công tắc trả lời gia đình (Cài đặt), hoặc gõ `dừng gửi` trong nhóm điều hành để dừng mọi tin bot đang gửi.

## Giai đoạn 3: chấm bài

Giai đoạn 3 cho Vinh chấm bài Workbook như một trợ giảng cẩn thận, ở các lớp có trợ giảng là Vinh: giữ đáp án của từng trang sách (giáo viên gửi một lần), đọc ảnh bài học viên, chấm bằng máy theo đáp án, viết một nhận xét ngắn, đánh dấu đỏ trên ảnh, rồi đưa cả lượt bài cho GV của lớp duyệt. **Không bài nào về học viên khi GV chưa duyệt**, trong suốt giai đoạn này. Hai tính năng mới cài đều ở mức **nháp**. Tên và lớp trong ví dụ là tên bịa.

| Tính năng (tên trên trang Tính năng) | Làm gì |
|---|---|
| **Đáp án để chấm bài** | GV gửi ảnh trang đáp án trong sách giáo viên ("Đáp án trang 24 sách B2 nhé") hoặc gõ đáp án; Vinh đọc lại thành danh sách đánh số, GV trả lời "ok" thì lưu. Mọi lớp học cùng sách dùng chung. Trang còn thiếu đáp án thì Vinh hỏi GV mỗi ngày một tin. |
| **Chấm bài workbook** | Chấm bài Workbook học viên gửi; 08:00 Chủ nhật gửi GV cả lượt bài của tuần (một tin tóm tắt rồi ảnh bài đã đánh dấu); GV sửa và duyệt; duyệt xong Vinh gửi bài kèm điểm và nhận xét vào nhóm riêng của gia đình và ghi điểm cho thống kê thứ 2. |

### Trước khi bật

- **Chạy bộ chấm thử của từng trình độ** (trên máy PC, việc của Tri): khoảng 30 trang bài thầy cô đã tự chấm cho mỗi trình độ. Trình độ nào chưa đạt (khớp ít nhất 95 % số câu trên ít nhất 30 trang) thì ở mức cần duyệt Vinh vẫn chấm nhưng **chấm thử, im lặng**: GV và gia đình không nhận gì. Hỏi "B2.2 chấm xong chưa?" thì Vinh nói trình độ đó đang chấm thử và vì sao.
- **Sách của từng lớp và đáp án.** Mỗi lớp cần biết dùng sách nào (Vinh tự hỏi GV) và có đáp án các trang được giao. Tên bài tập trong kế hoạch tuần nên ghi trang ("Workbook trang 24").
- **Nhóm riêng của gia đình đã xác nhận**, như Giai đoạn 2: bạn chưa có nhóm đã xác nhận thì chỉ ghi điểm, không gửi bài.

### GV thêm đáp án thế nào

Nhắn riêng cho Vinh ảnh trang đáp án và câu "Đáp án trang 24 sách B2 nhé" (hoặc gõ: "đáp án trang 24 bài 1: 1 went, 2 saw/seen"). Vinh gửi lại danh sách đánh số: đúng thì trả lời **"ok"**; sai một câu thì nhắn "bài 1 câu 3 là has gone" rồi "ok". Đáp án đã lưu sửa được: "Bài 3 câu 2 chấp nhận cả 'has gone'", "bỏ câu 4, không tính"; Vinh đọc lại trước khi sửa, và bài đang chờ duyệt của trang đó được chấm lại.

### GV duyệt và sửa bài chấm thế nào

1. **Chủ nhật 08:00**: Vinh nhắn riêng GV một tin tóm tắt lượt bài của lớp (mã #A): từng bạn, điểm, số câu Vinh đọc chưa chắc, bài nộp muộn, bạn nào còn chờ đáp án. Sau đó là ảnh bài của từng bạn, đánh dấu đỏ, câu chưa chắc có dấu **?**.
2. Đúng hết thì trả lời **"ok"** (kèm mã nếu có hai lớp đang chờ). Câu chưa chắc phải được quyết, hoặc trả lời **"ok hết"** để tính theo cách Vinh đọc. Câu chưa chắc không bao giờ bị tính sai.
3. Muốn sửa, nhắn bình thường: "Minh câu 3 đúng, câu 5 sai; An 8,5", "An câu 5 sai, đáp án là went", "Nhận xét của Minh: chữ đẹp hơn rồi, cố lên", "Bài Minh để chị chấm tay", "chấm lại bài của Hà", "cho chị xem bài của Hà". Trả lời thẳng vào ảnh bài của bạn nào thì không cần ghi tên. Vinh đọc lại với điểm mới, trả lời "ok" mới sửa.
4. Bài nộp muộn chấm xong thì 18:00 gửi thêm một lượt. 20:00 Chủ nhật chưa duyệt thì Vinh nhắc; 11:00 thứ 2 vẫn chưa thì ban quản lý được báo và duyệt thay được ("duyệt bài chấm lớp B2.2").

Mỗi lần GV sửa khác Vinh được ghi lại để đo độ chính xác. Ban quản lý, chuyên môn hỏi "Chấm bài có chính xác không?" thì Vinh trả lời theo từng trình độ: 4 tuần qua GV giữ nguyên bao nhiêu phần trăm số câu, bao nhiêu phần trăm số bài điểm lệch không quá 0,25, bộ chấm thử đạt chưa. Sáng thứ 2, tin buổi sáng có mục "Chấm bài" với các số này. Trong giai đoạn này GV vẫn duyệt mọi lượt, kể cả khi đã rất chính xác.

### Phụ huynh và học viên thấy gì với bài chấm

- **Khi nộp bài**: như Giai đoạn 2 (một 👍). Ảnh mờ, tối quá thì một câu nhờ chụp lại.
- **Sau khi GV duyệt** (ban đêm thì sáng hôm sau), trong nhóm riêng của gia đình: ảnh bài đánh dấu đỏ kèm "Em gửi bài Workbook tuần này cô đã chấm nhé: 8,5/10." và nhận xét của cô.
- **Khi hỏi** trong nhóm riêng: "Bài workbook tuần này em được mấy điểm?" thì Vinh nói điểm và nhận xét nếu bài đã gửi về; chưa thì "cô đang chấm, xong em gửi em nhé". "Sao câu 3 em sai ạ?" thì Vinh nói em đã viết gì và, chỉ khi câu đó sai trong bài đã gửi về, đáp án đúng. Bài chưa gửi về thì không bao giờ có đáp án; hỏi về bạn khác thì Vinh không nói.
- **Khi nói chấm sai** ("Cô chấm nhầm câu 5 của cháu rồi ạ"): Vinh trả lời một câu và GV nhận trang bài đó; GV sửa thì gia đình nhận lại bài đã sửa.

### Mỗi mức làm gì với tính năng giai đoạn 3

- **Nháp**: chấm như thật nhưng chỉ là dữ liệu nội bộ; tin lượt bài cho GV, ảnh bài, câu cho gia đình chỉ là bản nháp ở trang Tính năng. Không lượt nào được duyệt nên không bài nào được gửi về. Đáp án: bản đọc lại chỉ là nháp, không lưu.
- **Cần duyệt**: mức cao nhất của "Chấm bài workbook" trong giai đoạn này: bài chỉ về gia đình sau khi GV (hay ban quản lý) duyệt lượt bài. Trình độ chưa đạt bộ chấm thử thì chấm im lặng.
- **Tự động** (chỉ "Đáp án để chấm bài"): bản đọc lại đi thật, GV trả lời "ok" là lưu.

Muốn dừng chấm bài: đưa "Chấm bài workbook" về **tắt** ở trang Tính năng. Bài đã chấm vẫn giữ.

## Giai đoạn 4: theo dõi học viên và báo cáo

Phần này dành cho ban quản lý và giáo viên. Phụ huynh và học viên không bao giờ thấy cờ theo dõi, danh sách việc chưa làm đúng
quy chế hay báo cáo tháng. Vinh chỉ nêu sự việc kèm ngày và điều trong quy chế, không xếp loại ai và không tính tiền.

| Việc | Vinh tự làm | Hỏi Vinh, ví dụ |
|---|---|---|
| **Học viên cần để ý** | Báo ngay GV và ban quản lý khi một bạn vắng 2 trong 4 buổi gần nhất, thiếu bài 2 tuần, hoặc điểm giảm 3 tuần liền | "Lớp chị có bạn nào đáng lo không?", "Minh dạo này thế nào?", "Chị nhắc Minh rồi" |
| **Lượt chấm tay và học viên mới** | Sáng thứ 2 báo GV tuần này tự chấm bài bạn nào; hai tuần đầu báo tình hình bạn mới | "Tuần này chị chấm bài bạn nào?", "Lớp chị có bạn mới nào không?" |
| **Thi giữa kỳ, cuối kỳ** | Báo GV trước 2 buổi; sau 3 ngày nhắc một lần nếu còn thiếu điểm | "B2.2 khi nào thi giữa kỳ?", "Lớp nào chưa nhập điểm thi?" |
| **Việc chưa làm đúng quy chế** | 9:00 thứ 2 gửi một danh sách đánh số vào nhóm điều hành | "Tháng này GV nào trễ báo cáo nhiều?", "Xác nhận 1, 3; bỏ 2 vì mất điện" |
| **Ghi nhớ** | Dùng câu trả lời đã ghi nhớ trước khi chuyển cho người khác | "Ghi nhớ: lớp B2.2 nghỉ Tết từ 10/2" |
| **Báo cáo tháng** | 8:00 ngày mùng 1 gửi vào nhóm điều hành | "Báo cáo tháng 11" |

Học viên cần để ý, lượt chấm tay và lịch thi bắt đầu ở mức "nháp". Danh sách việc chưa làm đúng quy chế, ghi nhớ và báo cáo
tháng chỉ gửi cho ban quản lý nên chạy ngay. Điều học phí, hoàn tiền, nhân sự và khiếu nại đã ghi nhớ thì Vinh không bao giờ
nói với phụ huynh.

## Sổ tay của Vinh

Vinh làm việc như một trợ giảng: chưa rõ thì hỏi, được dặn thì làm theo, chưa làm được thì ghi lại. Cứ nói tự nhiên:

- **Dặn cách làm**: "lớp B1.9 nhắc bài lúc 20h thôi nhé", "đừng nhắc bạn An tuần này", "buổi sau thầy Nam dạy thay". Giáo viên và
  trợ giảng dặn cho lớp mình, ban quản lý cho mọi lớp. Người dưới dặn ngược người trên thì Vinh chưa đổi và nói ai đã dặn.
- **Cách gọi, biệt danh**: "gọi chị là chị Hoa nhé", "Bin là Gia Bảo lớp B1.9".
- **Xem và bỏ**: "em nhớ gì về lớp B1.9?", "bỏ cái dặn hôm qua đi".
- **Vinh hỏi thầy cô**: trả lời ngay trong nhóm là được, không cần mã. Chưa ai trả lời thì Vinh nhắc lại trong giờ làm việc, rồi
  báo nhóm vận hành một lần.
- **Hỏi Vinh đang vướng gì**: "em đang vướng những gì?", "có ai góp ý gì không?" (ban quản lý).

Trang **Sổ tay** trên Bảng điều khiển có đủ: câu đang chờ, điều Vinh nhớ và làm theo (bỏ, sửa, trả về như trước), và việc cần sửa
kèm nút "Chép cho người làm phần mềm". Vinh không nhớ chuyện tiền, sức khỏe, gia đình hay nhận xét về học viên. Chi phí, quyền, việc
phải duyệt, giờ im lặng không đổi được bằng lời nói. Tính năng bắt đầu ở "nháp"; chi tiết: [Sổ tay](../features/notebook.md).

## Khi có gì lạ

Xem [Khi có sự cố](su-co.md). Muốn bot làm thêm việc gì, xem [Nhờ sửa hoặc thêm tính năng cho bot](yeu-cau-tinh-nang.md).
