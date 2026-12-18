# Dùng Linglot hằng ngày

Hướng dẫn này nói cô dùng bot mỗi ngày thế nào: xem Bảng điều khiển, ra lệnh trong nhóm điều hành, đọc tin buổi sáng, trả lời các mã #G và #A, và xem bản nháp.

Tên người, tên lớp trong các ví dụ dưới đây là tên bịa.

## Mở Bảng điều khiển

Bấm đúp biểu tượng **Bảng điều khiển Linglot** trên màn hình nền. Trang mở trong trình duyệt, chỉ mở được trên chính máy cài bot.

Trên cùng là thanh menu xanh với năm nút: **Trạng thái**, **Zalo**, **Tính năng**, **Cài đặt**, **Bảo trì**.

Nếu trình duyệt báo "Cần mã truy cập. Mở Bảng điều khiển bằng biểu tượng trên màn hình nền.", cô đóng trang và mở lại bằng biểu tượng (đừng gõ địa chỉ bằng tay).

## Trang Trạng thái

Đây là trang đầu tiên. Dòng chữ đậm trên cùng tóm tắt:

- "Mọi thứ đang chạy tốt."
- "Mọi thứ chạy, có 1 điều cần chú ý."
- "Có 1 việc cần xử lý."

Bên dưới là các ô, mỗi ô một việc, có dấu ở đầu:

- ✔ (viền xanh lá): tốt.
- ⚠ (viền vàng): cần chú ý.
- ✖ (viền đỏ): lỗi, cần xử lý.
- – (viền xám): chỉ để biết.

Các ô gồm: Zalo (đã kết nối chưa), AI (đã có khóa chưa), Google (chưa dùng ở giai đoạn này), Hàng đợi (bao nhiêu tin chờ gửi, bao nhiêu bản nháp), Tin gửi gần nhất, Sao lưu, Phiên bản. Ô vàng hoặc đỏ luôn có dòng **"Việc cần làm: …"** và thường có chữ **Mở** để đi thẳng tới trang cần sửa.

Cuối trang là bảng **Nhóm cần xác nhận**: các nhóm Zalo bot đoán được loại và lớp nhưng chưa ai xác nhận.

<!-- ảnh: trang Trạng thái (thêm khi cài trên máy thật, Task 33) -->

## Trang Tính năng và bản nháp

Mỗi tính năng là một khung: tên ("Sổ nhóm Zalo", "Phòng điều khiển", "Bảo trì tự động"), một dòng nói tính năng làm gì, mức hiện tại, và bốn nút:

- **tắt**: không làm gì cả.
- **nháp**: chỉ soạn nháp để mình xem, không gửi gì lên Zalo.
- **cần duyệt**: soạn xong, hỏi ban quản lý duyệt rồi mới gửi.
- **tự động**: tự làm và tự gửi, không hỏi lại.

Nút đang dùng có chữ "(đang dùng)". Nên đi lần lượt: nháp, rồi cần duyệt, rồi tự động.

Để đổi mức:

1. Bấm nút mức muốn chuyển trong khung của tính năng đó.
2. Nếu chọn **tự động**, trang hỏi lại "Chuyển … sang tự động?". Bấm **Đồng ý, chuyển sang tự động**, hoặc **Không, quay lại**.
3. Trang báo "Đã chuyển … sang mức …".

**Bản nháp.** Dưới mỗi khung có dòng "… bản nháp (hiện 5 mới nhất)". Bấm vào dòng đó để mở bảng: **Lúc**, **Nhóm**, **Nội dung nháp**. Đây là những gì bot *sẽ* gửi nếu đang ở mức tự động. Cô đọc nháp mỗi ngày trong tuần đầu: nếu nháp đúng nhiều ngày liền thì mới bật lên.

<!-- ảnh: trang Tính năng (thêm khi cài trên máy thật, Task 33) -->

Mới cài, mọi tính năng ở mức **nháp**: cô gõ lệnh trong Zalo thì bot **không trả lời trong nhóm**, câu trả lời nằm ở bản nháp của "Phòng điều khiển". Sau lần kiểm tra đầu tiên, cô (hoặc Tri) chuyển "Phòng điều khiển" sang **tự động** để bot trả lời lệnh ngay. Việc gửi thông báo tới các nhóm vẫn luôn cần ban quản lý duyệt.

## Trang Cài đặt: sửa một cài đặt

Phần **Sửa cài đặt** liệt kê các cài đặt cô được xem, mỗi nhóm một dòng gập (ví dụ "Phòng điều khiển", "Hàng đợi gửi tin", "Tự cập nhật"). Mỗi dòng trong bảng có: tên cài đặt bằng tiếng Việt (ví dụ "Giờ gửi tin buổi sáng vào nhóm điều hành"), ô giá trị và nút **Lưu**, và giá trị mặc định.

Có ba loại dòng:

- Dòng thường (giờ gửi tin, giờ tự cập nhật, số ngày giữ dữ liệu…): cô sửa rồi bấm **Lưu**.
- Dòng giới hạn gửi tin và giờ im lặng: ngoài ô giá trị còn ô "Gõ chữ THAY DOI để xác nhận". Đây là giới hạn giữ cho tài khoản Zalo an toàn: chỉ đổi khi Tri đồng ý.
- Dòng ghi "Chỉ xem: nhờ Tri đổi." (ví dụ lưu nội dung tin của phụ huynh, nơi gửi thông báo, nhà cung cấp AI): cô chỉ xem, nhờ Tri đổi.

1. Bấm vào dòng gập của nhóm để mở bảng.
2. Sửa ô giá trị. Giờ thì chọn giờ và phút; bật/tắt thì chọn **bật** hoặc **tắt**. Với dòng giới hạn, gõ thêm `THAY DOI` vào ô xác nhận.
3. Bấm **Lưu** ở đúng dòng đó.
4. Trang báo "Đã lưu …" và cài đặt có hiệu lực ngay. Nếu giá trị sai, trang báo đỏ "… không hợp lệ …" và không lưu gì.

Cài đặt đã sửa hiện ở phần **Cài đặt đã chỉnh riêng**, có nút **Đặt lại** để quay về mặc định. Với giới hạn gửi tin và giờ im lặng, nút **Đặt lại** cũng cần gõ `THAY DOI`. Dòng ghi "Mục này Tri đổi." thì không có nút: Tri đặt lại giúp. Mỗi lần sửa hay đặt lại được ghi ở **Lịch sử thay đổi cài đặt** (lúc nào, giá trị trước và sau). Không chắc thì hỏi Tri trước khi đổi.

## Ra lệnh cho bot trong nhóm điều hành

Nhóm điều hành là nhóm Zalo đã chọn ở trang Cài đặt (ô "Nhóm điều khiển"). Lệnh cũng dùng được trong nhóm thử nghiệm, hoặc nhắn riêng cho tài khoản Linglot. Chỉ người là **ban quản lý** mới dùng được. Gõ có dấu hay không dấu, chữ hoa hay thường đều được.

Ở nhóm khác, bot không trả lời lệnh.

### Hỏi tình hình bot

Cô gõ:

```
Trạng thái
```

Bot trả lời (ví dụ):

```
Linglot chạy bình thường (phiên bản 2026.12.20-57).
Zalo: đã kết nối (Linglot).
Hàng đợi: 0 tin chờ gửi, 3 tin nháp.
Hôm nay đã gửi 5 tin.
Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm.
```

"Tình hình bot" cũng được.

### Hỏi bot đã gửi gì hôm nay

Cô gõ `Bot đã gửi gì hôm nay`. Bot trả lời:

```
Hôm nay (21/12) bot đã gửi 14 tin:
- trả lời lệnh: 9 tin
- xin duyệt: 5 tin
```

Muốn xem một lớp, cô gõ `Đã gửi gì hôm nay lớp B1.7`. Bot chỉ đếm số tin, không chép lại nội dung.

### Nhờ bot gửi thông báo tới nhiều nhóm

Cô gõ "Gửi các nhóm", tên các lớp, dấu hai chấm, rồi nội dung:

```
Gửi các nhóm B1.7, B2.2: Mai cả lớp nghỉ học.
```

Cũng có thể ghi "tất cả nhóm chính" hoặc "thử nghiệm" thay cho tên lớp.

1. Bot trả lời "Mình đã đưa bản xem trước vào nhóm điều hành, chờ duyệt (#A1)."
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
   ```

3. Một người ban quản lý duyệt (xem "Trả lời mã #A" bên dưới).
4. Bot gửi lần lượt từng nhóm, mỗi nhóm cách nhau 15 đến 40 giây, và báo tiến độ nhiều nhất hai lần, ví dụ "Đã xử lý 2/4 nhóm, đang gửi tiếp." rồi "Gửi xong: 4/4 nhóm đã nhận tin."

**Giai đoạn thử.** Hiện nay bot chỉ được gửi vào nhóm thử nghiệm. Gửi tới nhóm lớp thì bản xem trước vẫn hiện đủ, nhưng khi duyệt bot trả lời "Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm. Tin này chưa được gửi đi." Muốn thử thật, cô gõ `Gửi các nhóm thử nghiệm: Chiều nay bot thử gửi tin.`

**Gần tối.** Từ 21:30 đến 07:00 bot không gửi vào nhóm có phụ huynh và học sinh. Nếu duyệt muộn, bot báo "Bây giờ không kịp gửi xong trước 21:30 nên mình giữ tin đã duyệt, sẽ bắt đầu gửi lúc 07:00. Gõ "hủy tin giữ" nếu không muốn gửi nữa." Muốn bỏ, cô gõ `Hủy tin giữ`; bot trả lời "Đã hủy 1 tin đang giữ."

Nội dung đã xem trước thì không sửa được. Muốn đổi chữ, cô trả lời "không" để hủy rồi gõ lệnh mới.

### Xem bot làm được gì

Cô gõ `Hướng dẫn` (hoặc "Giúp"). Bot trả lời:

```
Phòng điều khiển làm được các việc sau (dành cho ban quản lý):
- "Trạng thái": xem bot đang chạy thế nào.
- "Bot đã gửi gì hôm nay" hoặc "Đã gửi gì hôm nay lớp B1.7": xem số tin đã gửi.
- "Gửi các nhóm B1.7, B2.2: nội dung" hoặc "Gửi các nhóm tất cả nhóm chính: nội dung": mình đưa bản xem trước, ban quản lý trả lời "ok" kèm mã #A thì mới gửi.
- Mỗi sáng 07:30 mình gửi một tin tóm tắt vào nhóm này.
- "Hủy tin giữ": bỏ các tin đã duyệt nhưng đang giữ tới sáng.
```

### Người không phải ban quản lý

Nếu một người không có quyền gõ lệnh (và gọi bot), bot trả lời đúng một câu: "Việc này chỉ ban quản lý làm được. Bạn nhờ một anh chị trong ban quản lý giúp nhé." Muốn cho người đó quyền, cô vào **Cài đặt**, phần **Người và vai trò**.

## Trả lời mã #A (duyệt)

Mỗi việc cần duyệt có một mã như **#A1**, **#A2**. Trong nhóm, cô duyệt bằng một trong ba cách:

1. Gõ mã kèm chữ ok: `#A1 ok`
2. Bấm trả lời (trích dẫn) đúng tin xem trước rồi gõ `ok`.
3. Thả biểu tượng 👍 vào tin xem trước.

Bot trả lời "Đã duyệt #A1." rồi bắt đầu làm.

- Chữ dùng để duyệt: ok, oke, okay, đồng ý, duyệt, chuẩn, 👍.
- Chữ dùng để từ chối: không, từ chối, hủy. Ví dụ `#A1 không`. Bot trả lời "#A1 đã bị từ chối."
- Câu khác, ví dụ "#A1 ok nhưng đổi giờ", **không** phải là duyệt. Bot trả lời "Chưa duyệt #A1. Gõ 'ok' để duyệt hoặc 'không' để từ chối."
- Chỉ gõ "ok" trống không trong nhóm thì bot không biết cô duyệt việc nào, nên phải kèm mã hoặc trích dẫn.
- Sau 24 giờ không ai duyệt, bot báo "#A1 đã hết hạn, chưa có gì được gửi."

## Trả lời mã #G (xác nhận nhóm)

Mỗi ngày lúc 18:00, nếu có nhóm Zalo bot chưa chắc là của ai, bot gửi một tin vào nhóm điều hành, tối đa 10 mục:

```
Linglot cần xác nhận 2 nhóm:
#G7 nhóm "B2.2. Minh Hiền" → Phạm Minh Hiền (B2.2)? Trả lời #G7 đúng / #G7 sai / #G7 là <tên>
#G8 nhóm "B2.2. Mi An" chưa khớp bạn nào trong lớp B2.2. Trả lời #G8 là <tên>
```

Cô trả lời từng mã, mỗi câu một dòng hoặc mỗi câu một tin:

- `#G7 đúng`: đúng là nhóm riêng của bạn đó. Bot trả lời "Đã ghi nhận #G7: nhóm "B2.2. Minh Hiền" là của Phạm Minh Hiền (B2.2)."
- `#G7 sai`: không phải bạn đó.
- `#G8 là Trần Mi An`: chỉ đúng tên bạn học sinh.
- `#G8 không phải nhóm riêng`: nhóm này không phải nhóm riêng của học sinh nào.
- Bạn rời lớp: `#G10 giữ` hoặc `#G10 đóng` (đóng thì bot sẽ không gửi gì vào nhóm đó).
- Nhóm đổi tên sang lớp khác: `#G11 đúng` (bạn chuyển lớp) hoặc `#G11 sai` (giữ lớp cũ).

Bot không gửi gì cho gia đình qua một nhóm riêng khi chưa có người xác nhận nhóm đó.

Muốn xem lại các nhóm đang chờ, cô gõ `Nhóm chưa khớp`. Muốn bot đọc lại danh sách nhóm Zalo ngay, gõ `Đồng bộ nhóm`; bot trả lời ví dụ "Đã đồng bộ 40 nhóm: 1 nhóm mới, 0 nhóm đổi tên, 0 nhóm bot không còn trong."

Khi "Sổ nhóm Zalo" còn ở mức nháp, các câu trả lời #G chưa có tác dụng.

## Đọc tin buổi sáng

Mỗi sáng 07:30 bot gửi một tin vào nhóm điều hành, ví dụ:

```
Tin buổi sáng của Linglot, 21/12
Bot: chạy bình thường; Zalo đã kết nối.
Hôm qua bot đã gửi 12 tin.
Tin nháp hôm qua: 30
- sổ nhóm: 30 tin
Có 3 nhóm chưa có người xác nhận.
Cảnh báo từ lần trước:
- Đồng hồ máy tính bị lệch
Thành viên mới trong phòng điều khiển (chưa được cấp quyền):
- Cô Lan
```

Cách đọc:

- **Bot / Zalo**: bot có chạy bình thường không, Zalo có kết nối không.
- **Hôm qua bot đã gửi**: tổng số tin thật đã gửi.
- **Tin nháp hôm qua**: những gì bot đã soạn nhưng chưa gửi, theo từng tính năng. Xem chi tiết ở trang **Tính năng**.
- **Nhóm chưa có người xác nhận**: trả lời các mã #G lúc 18:00.
- **Cảnh báo từ lần trước**: việc đã xảy ra từ tin sáng hôm trước (bot dừng, một việc định kỳ bị bỏ qua…). Xem chi tiết ở **Bảo trì**, phần "Lỗi và cảnh báo gần đây".
- **Thành viên mới trong phòng điều khiển**: người mới vào nhóm điều hành, chưa có quyền. Nếu họ là ban quản lý, cô cấp quyền ở **Cài đặt**.

Dù nhiều việc đến đâu cũng chỉ có một tin buổi sáng. Khi "Phòng điều khiển" còn ở mức nháp, tin buổi sáng cũng chỉ là bản nháp.

## Khi có gì lạ

Xem [Khi có sự cố](su-co.md). Muốn bot làm thêm việc gì, xem [Nhờ sửa hoặc thêm tính năng cho bot](yeu-cau-tinh-nang.md).
