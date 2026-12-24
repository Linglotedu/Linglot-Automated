# Nhận bài nộp / Homework received (submissions)

## Mục đích

Vinh thay trợ giảng ghi lại bài tập học viên gửi: ảnh, file hoặc link gửi vào nhóm riêng (hoặc nhóm chính) thành một "bài nộp" của học
viên đó, biết là bài nào (Workbook, K12, Shadowing, vở ghi…), có muộn không, và thả 👍 để gia đình biết đã nhận. Bảng thứ 6, thống
kê thứ 2, nhắc nộp bài và đọc điểm dùng các bài nộp này.

## Ai dùng

- Học viên và phụ huynh: gửi ảnh, file như hằng ngày; thấy 👍 trên tin của mình.
- GV, TA của lớp và BQL: hỏi ai chưa nộp, ghi nhận bài nhận qua tin riêng, tính đúng hạn, gia hạn. Chuyên môn: hỏi ai chưa nộp.

## Khi nào chạy

- **Khi có ảnh, file hoặc link tới file** (Drive, Docs, Google Photos, OneDrive, Dropbox; không tính video, ghi âm, bảng tính, biểu mẫu) từ người không phải nhân viên, trong nhóm của lớp đang học:
  - nhóm riêng hoặc 1-1 đã xác nhận: bài của học viên của nhóm, ai gửi cũng vậy; Vinh thả 👍 trên tin đầu của bài;
  - nhóm riêng chưa xác nhận: chỉ ghi nội bộ, không thả cảm xúc, không nhắn gì;
  - nhóm chính: bài của con người gửi, nếu người đó ở đúng một nhóm riêng của lớp; thả 👍, không viết gì. Chỉ có link thì không tính.
- **Một đợt gửi** là các ảnh cách nhau không quá `burstMinutes` (2 phút). Vinh ghi ngay theo quy tắc: theo chú thích ("K12",
  "workbook", "vở ghi"…), không có thì bài dạng trang có hạn gần nhất mà em chưa nộp.
- **Bài nào**: hết đợt, AI xem một lần tất cả các trang (tối đa `visionPages`), cùng lời gia đình nhắn từ 5 phút trước đó, và nói
  từng trang thuộc bài nào trong các bài đang mở của em (kể cả bài tuần trước, bài được gia hạn); mỗi bài thành một bài nộp. Không
  gọi AI khi mỗi ảnh đã ghi rõ một loại bài, hoặc chỉ còn một bài và không ai nhắn gì. Trang không thuộc bài nào thì để "chưa xếp
  được". Ảnh kết quả K12, Shadowing được chuyển cho [ghi điểm](scores-capture.md).
- **Link**: Vinh không mở được, nên chỉ xếp theo lời nhắn và tên file; không có gì để biết thì "chưa xếp được". Bài gửi bằng link
  không được chấm tự động; "ai chưa nộp" đưa link để thầy cô mở.
- **Lời nhắn** trong nhóm gia đình chỉ nhớ tạm trong máy khoảng 30 phút, không lưu.
- **Ba quyển vở** (vở ghi, vở chữa Workbook, vở chữa bài viết): không rõ quyển nào thì Vinh hỏi em một câu. Vở sạch đẹp được khen
  một câu, mỗi quyển một tuần một lần.
- **"Em nộp rồi"**: em hoặc phụ huynh báo đã làm TAK12, bài web thì Vinh ghi lại để thôi hỏi; đó là lời em, danh sách kết quả mới
  quyết định. Bài giấy thì cần ảnh.
- **Nộp muộn**: sau hạn tối thứ 7 (23:59, hoặc hạn riêng, hoặc ngày gia hạn) là muộn; sau 20:00 chủ nhật được giữ nhưng tính là không
  làm, trừ khi thầy cô gia hạn hoặc ghi nhận. Vinh không bao giờ tự gia hạn.

## Theo quy định nào

BS-1 (§7, §9): chốt 20:00 chủ nhật, "em nộp rồi", ba quyển vở. Điều 14 (nộp muộn nhất tối thứ 7). Quy trình trợ giảng 3, 6.

## Lệnh

Nói tự nhiên; Vinh hiểu theo ý. Việc ghi và gia hạn được đọc lại và làm khi người hỏi đồng ý.

| Việc | Ví dụ | Ai |
|---|---|---|
| Ai chưa nộp (`homework.missing`, chỉ xem) | "B2.2 ai chưa nộp workbook?" / "who hasn't submitted workbook B2.2" | GV, TA của lớp, chuyên môn, BQL |
| Ghi nhận bài (`submission.mark`) | "Bài K12 của Lê An lớp B2.2 cô nhận qua tin riêng rồi", "tính đúng hạn workbook cho Minh Hiền" | GV, TA của lớp, BQL |
| Gia hạn (`submission.extend`) | "Cho Minh Hiền lớp B2.2 nộp K12 đến chủ nhật" | GV, TA của lớp, BQL; xong thì nhắn gia đình |
| Báo đã làm xong (`homework.claim`) | "em làm xong TAK12 rồi ạ" | học viên, phụ huynh, nhóm riêng |

Tên không rõ thì Vinh hỏi lại. Tuần mặc định là tuần này; nói "tuần trước" được. Gia đình báo đã nộp mà vừa có ảnh trong 2 giờ thì Vinh chỉ thả 👍; chưa có ảnh nào thì chờ 3 phút rồi
mới nói chưa thấy, ảnh tới trong lúc đó thì thôi.

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/submissions/` theo `language.family`: `unreadable` (nhờ chụp lại, một lần mỗi bài, chỉ nhóm đã xác
nhận), `extended`, `which-book`, `neat-good`/`neat-clear`, `claimed`. Ví dụ `extended`: "Hiền ơi, thầy cô cho em nộp K12 đến hết ngày
27/12 nhé." Trả lời "ai chưa nộp" cho nhân viên:

```
Lớp B2.2, tuần 21/12–27/12 (3 học viên):
- K12 (K12 buổi 12 (21/12), hạn 24/12): thiếu 1/3: Trần Hà; báo đã làm xong, chưa thấy kết quả: Phạm Minh Hiền
- Workbook (Workbook buổi 12 (21/12), hạn 25/12): thiếu 1/3: Phạm Minh Hiền; được gia hạn: Trần Hà (đến 29/12); nộp muộn: Lê An
```

Cách tính thiếu giống mọi câu trả lời khác (`missingFor`): điểm K12 đã nhập cũng là đã làm.

## Duyệt

Ghi nhận bài và gia hạn: người hỏi đồng ý bản đọc lại; ở "cần duyệt" BQL duyệt thêm (mã #A). "Ai chưa nộp" không cần duyệt.

## Chế độ

Bắt đầu ở "nháp": vẫn ghi bài nộp, nhưng 👍 và tin cho gia đình là bản nháp; ghi nhận và gia hạn trả lời "(Chế độ thử: chưa ghi gì.)".
"Tự động": làm thật.

## Có thể sai ở đâu

- **Xếp nhầm bài**: GV, TA sửa bằng "ghi nhận bài". Bài chưa xếp được nêu trong "ai chưa nộp".
- **AI lỗi hay hết ngân sách**: giữ cách xếp theo quy tắc (nhiều bài trong một đợt có thể ghi thành một), có thể "chưa xếp được"; không nhắn gì.
- **Không tải được ảnh** (Zalo không còn ảnh, quá 15 MB): nhờ gửi lại.
- **Phụ huynh có hai con cùng lớp** gửi ảnh vào nhóm chính: không biết của con nào nên không ghi.
- **Lớp chưa có kế hoạch tuần**: bài vẫn được ghi nhưng không gắn với bài nào.

## Tắt

Đặt chế độ của "submissions" về "tắt" ở mục Tính năng. Ảnh không được ghi: bảng thứ 6, thống kê và nhắc nộp bài coi như chưa ai nộp.

## Cài đặt

Phạm vi `submissions`, đổi được cho từng lớp:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `burstMinutes` | 2 | số phút giữa các ảnh vẫn là một đợt gửi |
| `minConfidence` | 0.7 | dưới mức này thì quy tắc nhờ AI xem, và lời AI không được dùng |
| `visionPages` | 20 | số trang tối đa AI xem mỗi đợt gửi |
| `praiseNeat` / `neatConfidence` | bật / 0.8 | khen vở sạch đẹp, khi AI chắc từ mức này |
