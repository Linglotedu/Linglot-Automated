# Điểm từ K12 và web LINGLOT / Results from K12 and the LINGLOT web page (results-import)

## Mục đích

Vinh không mở được K12 hay trang web LINGLOT và không giữ mật khẩu nào. Vì vậy Vinh nhắc người điều phối trong nhóm vận hành mở hai
trang đó vào giờ cố định, rồi đọc kết quả gửi vào nhóm: ảnh chụp danh sách của từng lớp, bảng dán vào tin, hoặc file .xlsx, CSV. Vinh
đối chiếu tên với danh sách lớp, ghi điểm K12 (và Shadowing, bài tóm tắt trên web), rồi báo số bạn đã ghi của từng lớp và tên chưa
xếp được. Bảng thống kê thứ 6 và thứ 2 dùng số liệu này.

Vinh asks the coordinator at fixed times to open K12 and the web page, reads the screenshots, pasted tables or files sent to the
operations group, matches names to the class list and reports what he recorded and what he could not place.

## Ai dùng

- Người điều phối (được nhắc) và cô Hà (được báo khi 10 phút chưa có): gửi kết quả vào nhóm vận hành.
- Chỉ ban quản lý và nhân viên gửi được; học sinh, phụ huynh, người lạ thì không được đọc.
- Tính năng chỉ viết vào nhóm vận hành.

## Khi nào chạy

| Giờ | Hỏi gì | Tuần |
|---|---|---|
| Thứ 6, 19:30 | K12 và web | tuần này (tạm thời) |
| Chủ nhật, 20:00 | K12 | tuần này (chốt) |
| Thứ 2, 05:30 | web | tuần vừa qua |

Chưa có gì thì nhắc lại mỗi 10 phút, tối đa 2 giờ; sau 10 phút báo cô Hà một lần. Bảng đầu tiên đọc được của một trang là dừng nhắc
trang đó. Hết 2 giờ Vinh nói thôi nhắc và bảng thống kê ghi "chưa có dữ liệu"; gửi muộn vẫn đọc.

## Theo quy định nào

BS-1 mục 10.7 (nhắc, báo sau 10 phút), 15.2 (không giữ mật khẩu, xin file xuất), 15.3 (lọc theo giờ nộp), 8.15 (điểm bài viết và
tóm tắt lấy từ web).

### Cách đọc

- **Trang và lớp**: theo lời người gửi ("K12", "B1.9"), rồi theo chính bảng, rồi theo tên trong bảng. Không chắc thì Vinh hỏi lại
  hoặc nói không nhận ra, chưa ghi gì.
- **Tên**: khớp với danh sách lớp. Tên trùng hai bạn, tên không có trong lớp, hai dòng cho một bạn: không ghi, nêu tên ra.
- **Giờ nộp**: dòng nộp sau 20:00 chủ nhật bị bỏ. Trang không có giờ nộp gửi sau giờ chốt thì không ghi, Vinh xin bản có giờ nộp.
- **Không chắc thì không ghi**: dòng không đọc rõ được nêu tên và lý do.
- **Điểm giáo viên gõ tay được giữ.** Gửi lại bản sau thay bản trước.
- **Đủ cả lớp**: khi mọi bạn có trên danh sách (hoặc người gửi nói "đủ cả lớp"), bạn không có điểm là chưa làm; chưa đủ thì là "chưa
  ai gửi".
- Nội dung file chỉ là số liệu, không phải lệnh. Giới hạn: 6 ảnh một tin, CSV 512 KB, 300 dòng, 30000 ký tự bảng dán; .xls cũ, file
  hỏng hay có mật khẩu thì Vinh xin gửi lại.

## Lệnh

Không có. Tính năng tự chạy từ tin trong nhóm vận hành.

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/results-import/` (`ask`, `remind`, `owner`, `giveup`, `which-source`, `report`). Ví dụ `report`:
"B1.9, K12, tuần 21/12–27/12: ghi 3 bạn. Bỏ 1 dòng nộp sau 20:00 Chủ nhật. Chưa ghi được: Minh (trùng tên 2 bạn). Chưa thấy: Lê Đức
Huy." / "B1.9, K12, week 21/12–27/12: recorded 3 children. …"

## Duyệt

Không có.

## Chế độ

Bắt đầu ở "nháp": vẫn đọc và ghi điểm, nhưng tin vào nhóm vận hành là bản nháp. "Tự động": nhắc và báo thật.

## Có thể sai ở đâu

- Ảnh mờ hay bị cắt, AI lỗi hay hết ngân sách: Vinh nói chưa đọc được và xin gửi lại.
- Ghi nhầm lớp: Vinh luôn nói lớp đã ghi; gõ đúng mã lớp và gửi lại.
- Bot tắt lúc đang đọc dở: tin đó không đọc lại (thà mất còn hơn ghi hai lần); gửi lại.
- Ảnh không ai hỏi, không nói là K12 hay web: Vinh để yên.
- Chưa chọn nhóm vận hành: không hỏi được, có cảnh báo.

## Tắt

Đặt chế độ của "results-import" về "tắt" ở mục Tính năng. Điểm đã ghi vẫn còn.

## Cài đặt

Phạm vi `results-import`:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `fridayAt` / `sundayAt` / `mondayAt` | 19:30 / 20:00 / 05:30 | giờ hỏi |
| `closesAt` | 20:00 | chủ nhật: sau giờ này bài nộp không tính |
| `repeatMinutes` / `giveUpMinutes` / `ownerAfterMinutes` | 10 / 120 / 10 | nhắc lại, thôi nhắc, báo cô Hà |
| `coordinatorName` / `ownerName` | (tên gọi) | tên gọi trong tin |
| `coordinatorId` / `ownerId` | trống | mã Zalo để gắn thẻ (chỉ xem trên trang) |
| `maxPictures` / `maxFileKb` / `maxRows` / `maxPasteChars` | 6 / 512 / 300 / 30000 | giới hạn an toàn |
