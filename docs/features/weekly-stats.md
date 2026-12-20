# Thống kê bài tập tuần / Weekly homework stats (weekly-stats)

## Mục đích

Sáng thứ 2 Vinh lập bảng thống kê bài tập tuần trước của từng lớp, gửi ảnh bảng kèm lời nhận xét để thầy cô hoặc ban quản lý
duyệt, 11:00 đăng lên nhóm chính, khen các bạn làm tốt nhất và quyển vở đẹp nhất, nhắn riêng nhẹ nhàng các em còn thiếu bài.
Còn bài chưa chấm thì Vinh nhắc giáo viên. Điểm có đến đâu Vinh ghi vào file của lớp đến đó.

## Ai dùng

- **Giáo viên, trợ giảng của lớp**: nhận ảnh bảng và câu hỏi duyệt trong nhóm giáo viên; trả lời "duyệt", hoặc sửa
  ("sửa Workbook của An thành 8,6", "sửa: bỏ khen vở", "sửa: bỏ khen An", hoặc sửa thẳng trong file). Còn bài chưa chấm thì
  nhận lời nhắc kèm lưu ý trừ lương.
- **Cô Hà, cô Hiền**: nhận cùng ảnh và câu hỏi trong nhóm vận hành; một người duyệt là đủ. 11:00 nhận một tin gom các lớp chưa
  đăng được và lý do.
- **Học sinh, phụ huynh**: đọc bài đăng trong nhóm chính; em còn thiếu bài nhận một tin riêng.

## Khi nào chạy

- **Chủ nhật 20:00** (`weekClosesAt`): chốt tuần; bài nộp sau đó coi như không làm.
- **Mỗi khi có điểm mới** (Vinh chấm, nhập từ K12 và web, thầy cô gõ): ghi vào file của lớp trong vài phút. Tab `VINH` luôn
  được ghi; tab thống kê của thầy cô chỉ khi lớp bật "Cho Vinh ghi vào các tab của giáo viên". Ô người đã viết không bao giờ bị
  ghi đè. Tab "THỬ NGHIỆM TRỢ GIẢNG" không bao giờ được đọc hay ghi.
- **Thứ 2, 09:00** (`draftAt`): lập bảng từ điểm Vinh có và những gì thầy cô viết trong file (cả bốn mẫu bảng đang dùng: tuần
  nằm ngang hay xếp chồng; tìm tuần theo ngày, cột theo tên bài, dòng theo tên học sinh).
  - Đủ rồi: gửi ảnh bảng (và ảnh quyển vở đẹp nhất nếu có) vào nhóm giáo viên và nhóm vận hành, kèm câu hỏi duyệt và nguyên
    văn lời sẽ đăng. Lớp chưa có nhóm giáo viên thì giáo viên chính nhận tin riêng kèm mã `#A…`.
  - Còn bài giáo viên chưa chấm: nhắn nhóm giáo viên loại bài đó, nhờ chấm và tự nhập điểm vào file trước 11:00, kèm lưu ý trừ
    lương.
  - Chưa có bảng kết quả TAK12 (K12) hoặc điểm trên web LINGLOT: không phải lỗi giáo viên, Vinh chờ (việc nhắc cô Hiền là của
    tính năng nhập kết quả).
- **Thứ 2, 11:00** (`postAt`):
  - Đã duyệt: đăng lên nhóm chính, ảnh bảng kèm lời nhận xét. Sau khi tin đi xong: nhắn riêng các em còn thiếu bài (chỉ nhóm
    riêng đã bật, không nhắn em đang nghỉ ốm), ghi nhận "tuần này đã đăng" (`stats.posted`).
  - Chưa ai duyệt: không đăng, nhắc nhóm giáo viên (sau đó theo bậc nhắc chung của giáo viên).
  - Còn bài chưa chấm: không đăng; cứ 60 phút (`hourlyMinutes`, nghỉ ban đêm) nhắc nhóm giáo viên chấm, cập nhật và tự đăng
    thống kê, đến khi Vinh thấy thống kê trên nhóm chính; ghi một sự việc (Điều 19 b) cho giáo viên chính, không ghi số tiền.
  - Nhóm vận hành nhận một tin gom mọi lớp chưa đăng được và lý do.
- Có người duyệt sau 11:00: đăng ngay, đến **22:00** (`until`). Sau đó không đăng nữa.
- Điểm đủ sau 11:00 (thầy cô điền file): Vinh thôi nhắc hằng giờ và gửi bảng để duyệt. Điểm đủ sau 22:00: Vinh nhờ giáo viên
  tự đăng. Đến hết thứ 5 vẫn chưa thấy thống kê thì Vinh thôi nhắc.
- **Người đã đăng**: một người trong ban của lớp đăng bảng trên nhóm chính (gõ chữ "thống kê" kèm ít nhất hai dòng điểm của
  học sinh trong lớp, hoặc ảnh mà AI thấy là bảng kết quả có tên học sinh của lớp; AI không đọc được thì chữ "thống kê" kèm ảnh
  là đủ), hoặc gõ "thống kê B2.2 đăng rồi": Vinh không đăng, thôi nhắc, và nhắn riêng các em chắc chắn còn thiếu bài lúc 11:00.

**Bảng:** cột theo thứ tự cố định Workbook | Bài viết | Shadowing | TAK12 | Vở ghi | Vở chữa Workbook | Vở chữa bài viết, chỉ
những loại kế hoạch tuần có giao (hoặc đã có điểm, hoặc thầy cô có cột trong file). Tuần có buổi học mà không đọc được kế hoạch
thì lấy cột của tuần trước. Ô:

- Workbook, Bài viết: điểm trên 10, dấu phẩy ("8,6"). Shadowing: phần trăm. TAK12: số câu đúng của bài 20 câu, 18–20 Rất tốt,
  15–17 Tốt, 10–14 Khá, 7–9 Đạt, dưới 7 Không đạt (bài dài ngắn khác tính theo tỉ lệ 90, 75, 50, 35 %); chưa làm bài nào
  "Chưa làm"; còn thiếu bài thì "Tốt, thiếu 1 bài". Vở: "Đã nộp" / "Chưa nộp" / "Thiếu".
- Ô trống chỉ khi chưa biết. Thứ 2 không đăng bảng còn ô trống.
- Ô thầy cô viết trong file được ưu tiên ("8,52", "Đầy đủ", "Not", "Nợ", "Miễn", "6.5 (nộp bù)", điểm bị Sheets đổi thành ngày
  như 7/5). Chữ không hiểu ("delay", "lười, nợ phí") và mọi chữ nói về AI: bảng gửi lớp để "–", người duyệt thấy nguyên văn.
- Em vào lớp giữa khóa: chỉ tính bài từ ngày em vào. Em đang tạm dừng nhắc: "–".
- Bài nộp sau 20:00 Chủ nhật: "Chưa nộp".
- Điểm Vinh chấm mà thầy cô chưa chuyển bài cho em: bảng gửi lớp ghi "Đã nộp", người duyệt thấy điểm trong ghi chú. Trong file của lớp thì điểm có ngay.

**Lời nhận xét** (chỉ từ số liệu, không chê ai): số bạn làm đủ bài; 1 đến 3 bạn tốt nhất (làm đủ mọi bài, điểm trung bình cao
nhất, ít nhất 70 %); quyển vở đẹp nhất. **Vở đẹp nhất**: AI xem tối đa 12 quyển đã nộp, chọn quyển đủ nội dung trước rồi mới
chữ đẹp, bỏ ảnh có mặt người, địa chỉ, số điện thoại, không chọn em đã được khen trong 4 tuần; người duyệt thấy ảnh trước.

## Theo quy định nào

BS-1 (§5, §6, §9, §10, §11, §14); Quy trình trợ giảng 7, 8; Điều 14.4; Điều 19 b.

## Lệnh

| Lệnh | Ai | Làm gì |
|---|---|---|
| `sửa <bài> của <tên> thành <giá trị>` (trong nhóm giáo viên, nhóm vận hành, tin riêng; có thể kèm mã `#A…` hoặc "B2.2:" ở đầu) | giáo viên, trợ giảng của lớp, ban quản lý | Sửa một ô, Vinh gửi ảnh bảng mới dưới cùng câu hỏi duyệt; lời duyệt là cho bản mới nhất. |
| `sửa: bỏ khen vở` / `sửa: bỏ khen <tên>` | như trên | Bỏ ảnh vở đẹp / không nêu tên bạn đó. |
| `sửa <bài> của <tên> lớp <lớp> thành <giá trị>` (`stats.correct`) / `change <name>'s <homework> in <class> to <value>` | như trên | Như trên, từ nơi khác. |
| `thống kê <lớp> đăng rồi` (`stats.seen`) / `the <class> stats are posted` | như trên | Báo đã có người đăng; Vinh thôi nhắc. |
| `thống kê <lớp> đăng chưa` (`stats.status`) / `were the <class> stats posted` | ban quản lý, chuyên môn, giáo viên của lớp | Chỉ đọc. |

`<bài>`: Workbook, bài viết (tóm tắt), Shadowing, TAK12 (K12), vở ghi, vở chữa Workbook, vở chữa bài viết.

## Tin nhắn mẫu

Mẫu nằm ở `packs/linglot/templates/weekly-stats/` (vi, en). Bài đăng nhóm chính (`post`), ví dụ:

```
Thống kê bài tập lớp B1.9, tuần 14/12 - 20/12.
Tuần này 9/12 bạn làm đủ bài.
Khen các bạn làm tốt nhất tuần: Lê An (Workbook 9,5; TAK12 Rất tốt).
Khen vở ghi tuần này của bạn Phạm Minh Hiền: ghi bài đầy đủ, chữ rõ ràng, sạch đẹp. Các em cùng học tập bạn nhé!
Tuần mới các em tiếp tục cố gắng nhé.
```

Nhắc 09:00 (`unmarked`): "Cô (Thầy) Lan ơi, lớp B1.9 còn bài Workbook chưa chấm. Thầy (cô) chấm ngay và tự nhập điểm vào file
của lớp trước 11:00 để kịp đăng thống kê nhé. Lưu ý: bài không chấm đúng hạn sẽ bị trừ lương." Từ 11:00 (`hourly`): "… chưa có
thống kê tuần vì còn bài Workbook chưa chấm. Thầy (cô) chấm, cập nhật điểm rồi đăng thống kê lên nhóm chính ngay giúp em nhé.
Lưu ý: …". Tin riêng (`note`): "Hà ơi, tuần vừa rồi em làm TAK12 rất tốt, thầy khen em. Em còn thiếu vở ghi, tuần này em cố
gắng nộp đủ giúp thầy nhé." Các mẫu khác: `picture`, `approval`, `approve-alone`, `version`, `reminder`, `post-it`, `operations`.

## Duyệt

Một lời "duyệt" (hoặc "#A… duyệt") của giáo viên, trợ giảng của lớp, cô Hà hoặc cô Hiền, ở nhóm giáo viên hay nhóm vận hành.
Cần duyệt ở mọi chế độ trừ nháp. Sửa sau khi đã duyệt thì lời duyệt cũ hết tác dụng, Vinh hỏi lại.

## Chế độ

Bắt đầu ở "nháp": bài đăng, tin riêng, lời nhắc và việc ghi file chỉ là bản nháp; không hỏi ai, không ghi sự việc. "Cần duyệt"
và "tự động" làm như trên (bảng thứ 2 luôn cần một người duyệt).

## Có thể sai ở đâu

- Không đọc được file: bảng lập từ điểm Vinh có, nhật ký ghi lại.
- Lớp không có đúng một nhóm chính: không đăng, nhóm vận hành biết lúc 11:00.
- Tin đăng còn trong hàng đợi sau 22:00: huỷ, ban quản lý được báo; không có tin riêng nào đi theo.
- Một ảnh trên nhóm chính bị AI coi nhầm là bảng: Vinh thôi nhắc; nếu bản của Vinh đang chờ duyệt thì ban quản lý được báo.
- Ảnh bảng do giáo viên chụp không có tên rõ: Vinh vẫn nhắc; giáo viên gõ "thống kê B1.9 đăng rồi".

## Tắt

Đặt chế độ của "weekly-stats" về "tắt". Không chốt tuần, không bảng, không ghi file; bài nộp vẫn tính tuần theo `weekClosesAt`.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `weekClosesAt` | 20:00 | Chốt tuần tối Chủ nhật |
| `draftAt` | 09:00 | Lập bảng, nhắc bài chưa chấm |
| `postAt` | 11:00 | Giờ đăng |
| `until` | 22:00 | Sau giờ này có duyệt cũng không đăng |
| `hourlyMinutes` | 60 | Nhắc lại khi còn bài chưa chấm |
| `kinds.<loại>` | bật cả 7 | Cột của bảng |
| `notes` | bật | Nhắn riêng em còn thiếu bài |
| `bestNotebook` | bật | Khen vở đẹp nhất kèm ảnh |
| `notebookReads` | 12 | Số vở AI xem mỗi tuần |
| `notebookRestWeeks` | 4 | Số tuần nghỉ trước khi khen lại cùng một em |
| `pictureReads` | 6 | Số ảnh trên nhóm chính AI xem mỗi tuần |

Bỏ: `reminderAt`, `bqlAt`, `deadline`, `praise` (lời khen K12 riêng), bảng ✅/❌ và dòng "Nhắc nhở" trong nhóm chính.
