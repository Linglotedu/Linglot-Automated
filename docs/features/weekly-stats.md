# Thống kê bài tập tuần / Weekly homework stats (weekly-stats)

## Mục đích

Sáng thứ 2 Vinh lập bảng thống kê bài tập tuần trước của từng lớp, gửi ảnh bảng kèm lời nhận xét cho thầy cô và ban quản lý xem trước,
11:00 đăng lên nhóm chính, khen các bạn làm tốt nhất và quyển vở đẹp nhất, nhắn riêng nhẹ nhàng các em còn thiếu bài. Còn bài chưa chấm
thì nhắc giáo viên. Điểm có đến đâu Vinh ghi vào file của lớp đến đó.

## Ai dùng

- **Giáo viên, trợ giảng của lớp**: nhận ảnh bảng trong nhóm giáo viên; không phải duyệt, chỉ sửa khi sai hoặc nói chưa muốn đăng.
- **Ban quản lý**: nhận cùng ảnh trong nhóm vận hành; 11:00 nhận một tin gom các lớp chưa đăng được và lý do.
- **Học sinh, phụ huynh**: đọc bài đăng ở nhóm chính; em còn thiếu bài nhận một tin riêng.

## Khi nào chạy

- **Chủ nhật 20:00** (`weekClosesAt`): chốt tuần; bài nộp sau đó coi như không làm.
- **Mỗi khi có điểm mới**: ghi vào file của lớp (tab `VINH` và tab thống kê của thầy cô, tắt được theo lớp). Ô người đã viết không
  bao giờ bị ghi đè.
- **Thứ 2, 09:00** (`draftAt`): lập bảng từ điểm Vinh có và những gì thầy cô viết trong file. Đủ thì gửi ảnh bảng và nguyên văn lời
  sẽ đăng vào nhóm giáo viên và nhóm vận hành. Còn bài giáo viên chưa chấm thì nhờ chấm và nhập điểm trước 11:00, kèm lưu ý trừ lương.
  Chưa có kết quả K12 hay web thì chờ ([results-import](results-import.md)).
- **Thứ 2, 11:00** (`postAt`): đủ điểm thì đăng, rồi nhắn riêng các em còn thiếu bài (nhóm riêng đã bật, không nhắn em đang ốm). Có
  người nói chưa đăng thì không đăng và báo nhóm vận hành. Còn bài chưa chấm thì không đăng, nhắc nhóm giáo viên mỗi 60 phút (nghỉ ban
  đêm) và ghi một sự việc cho giáo viên chính (Điều 19 b, không có tiền).
- Điểm đủ sau 11:00: gửi bảng xem trước và đăng 30 phút sau, đến **22:00** (`until`); muộn hơn thì nhờ giáo viên tự đăng. Hết thứ 5 thì
  thôi nhắc.
- **Người đã đăng**: thầy cô tự đăng bảng ở nhóm chính, hoặc báo đã đăng: Vinh không đăng, thôi nhắc, vẫn nhắn riêng các em thiếu bài.

**Bảng**: cột Workbook | Bài viết | Shadowing | TAK12 | Vở ghi | Vở chữa Workbook | Vở chữa bài viết, chỉ loại tuần đó có giao. Workbook,
Bài viết điểm trên 10 ("8,6"); Shadowing phần trăm; TAK12 theo mức (18–20 Rất tốt, 15–17 Tốt, 10–14 Khá, 7–9 Đạt; bài dài ngắn khác theo
tỉ lệ 90, 75, 50, 35 %); vở "Đã nộp" / "Chưa nộp". Ô thầy cô viết trong file được ưu tiên; chữ Vinh không hiểu thì bảng gửi lớp để "–".
Thứ 2 không đăng bảng còn ô trống.

**Lời nhận xét** chỉ từ số liệu, không chê ai: số bạn làm đủ bài, 1–3 bạn tốt nhất, quyển vở đẹp nhất (AI xem tối đa 12 quyển, đủ nội
dung trước rồi chữ đẹp; bỏ ảnh có mặt người hay thông tin riêng; không khen lại một em trong 4 tuần).

## Theo quy định nào

BS-1 (§5, §6, §9, §10, §11, §14); Quy trình trợ giảng 7, 8; Điều 14.4; Điều 19 b.

## Lệnh

Nói tự nhiên; Vinh hiểu theo ý.

| Ví dụ | Ai | Làm gì |
|---|---|---|
| "sửa Workbook của An thành 8,6", "sửa: bỏ khen vở", "sửa: bỏ khen An" (`stats.correct`) | giáo viên, trợ giảng của lớp, BQL | sửa bảng, gửi ảnh mới; bản mới nhất được đăng |
| "thống kê B2.2 đăng rồi" / "the B2.2 stats are posted" (`stats.seen`) | như trên | Vinh thôi nhắc |
| "thống kê B2.2 đăng chưa" (`stats.status`, chỉ xem) | BQL, chuyên môn, giáo viên của lớp | |

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/weekly-stats/` (`post`, `note`, `unmarked`, `hourly`, `picture`, `approval`, `approve-alone`,
`version`, `post-it`, `operations`). Ví dụ `post`:

```
Thống kê bài tập lớp B1.9, tuần 14/12 - 20/12.
Tuần này 9/12 bạn làm đủ bài.
Khen các bạn làm tốt nhất tuần: Lê An (Workbook 9,5; TAK12 Rất tốt).
Tuần mới các em tiếp tục cố gắng nhé.
```

## Duyệt

Không cần. Bảng được đưa ra xem trước ít nhất nửa giờ để ai thấy sai thì sửa hoặc nói chưa đăng; "Vinh bắt đầu đi" đã là lời đồng ý
cho Vinh đăng bảng.

## Chế độ

Bắt đầu ở "nháp": bài đăng, tin riêng, lời nhắc và việc ghi file là bản nháp; không ghi sự việc. "Tự động": làm như trên.

## Có thể sai ở đâu

- Không đọc được file: bảng lập từ điểm Vinh có.
- Lớp không có đúng một nhóm chính: không đăng, nhóm vận hành biết lúc 11:00.
- Tin đăng còn trong hàng đợi sau 22:00: hủy, ban quản lý được báo.
- Một ảnh ở nhóm chính bị coi nhầm là bảng: Vinh thôi nhắc; bản của Vinh sắp đăng thì báo ban quản lý.

## Tắt

Đặt chế độ của "weekly-stats" về "tắt". Không bảng, không ghi file; bài nộp vẫn tính tuần theo `weekClosesAt`.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `weekClosesAt` / `draftAt` / `postAt` / `until` | 20:00 / 09:00 / 11:00 / 22:00 | chốt tuần, lập bảng, đăng, giờ đăng muộn nhất |
| `hourlyMinutes` | 60 | nhắc lại khi còn bài chưa chấm |
| `kinds.<loại>` | bật cả 7 | cột của bảng |
| `notes` / `bestNotebook` | bật / bật | nhắn riêng em thiếu bài; khen vở đẹp nhất |
| `notebookReads` / `notebookRestWeeks` / `pictureReads` | 12 / 4 / 6 | giới hạn AI xem ảnh; số tuần trước khi khen lại một em |
