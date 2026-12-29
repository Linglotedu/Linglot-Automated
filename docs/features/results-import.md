# Lấy điểm từ K12 và web / Results import (results-import)

Vinh không mở được K12 hay web LINGLOT, nên hỏi người điều phối trong nhóm vận hành rồi đọc điểm từ ảnh, bảng dán hoặc file họ gửi.

Quy định: BS-1 §8, §10, §15; BS-8.

## Khi nào chạy

- Thứ 6 19:30: K12 và web, số tạm thời của tuần này.
- Chủ nhật 20:00: K12, số chốt tuần này.
- Thứ 2 05:30: web, tuần trước.
- Chưa có thì hỏi lại sau mỗi giờ, tối đa 2 giờ, tới khi có danh sách đầu tiên của trang đó; đọc xong thì nêu một lần các lớp chưa có danh sách (chỉ lớp Vinh đã bắt đầu). Lớp không có trong các danh sách K12 của tuần thì tính theo ảnh các bạn gửi: có ảnh là làm rồi, không có là chưa làm. Sau giờ đầu báo chủ trung tâm một lần. Hết giờ thì thôi chờ; gửi muộn vẫn đọc.
- Chỉ hỏi khi có lớp Vinh đã bắt đầu, có danh sách học viên và [không nghỉ](../architecture.md#3-what-every-feature-shares) hôm đó. Chủ nhật các lớp đó đều nghỉ thì thứ 2 hỏi cả K12.

## Lệnh

- "bỏ kết quả web lớp B1.9 vừa ghi đi, ảnh đó là của tuần trước" (take back the results …): bỏ mọi điểm lấy từ danh sách đó, điểm thầy cô gõ và ảnh các bạn gửi vẫn còn; Vinh lại đợi danh sách đúng. Quản lý và giáo viên, trợ giảng của lớp.

## Lưu ý

- Trang hoặc bảng ghi ngày của tuần khác ("Tuần 14/12-20/12") thì không ghi, Vinh nói đó là tuần nào và đợi tiếp. Bảng tuần của lớp (Bài chữa, Workbook, Vở ghi … cạnh nhau) không phải danh sách kết quả.
- Tự đọc tin của quản lý và nhân viên trong nhóm vận hành; ở nhóm khác thì khi thầy cô [nhờ ghi điểm](scores-capture.md). Người phụ trách một lớp hoặc khối chỉ gửi được cho lớp mình.
- Không rõ K12 hay web thì hỏi "k12 or web" (chờ trả lời 30 phút).
- Mỗi trang web LINGLOT là của một loại bài: danh sách Shadowing không nói gì về bài viết.
- Danh sách bài tập của K12 chỉ có số bài được giao và số bài đã hoàn thành: đủ bài thì ghi "Hoàn thành", còn thiếu thì ghi "Thiếu n bài" và vẫn nhắc, chưa bài nào thì là chưa làm. Bạn đã có điểm (ảnh bạn gửi, thầy cô gõ) thì giữ điểm đó, thêm "thiếu n bài".
- Bài nộp sau chủ nhật 20:00 bị bỏ, trừ lớp [được tính bài nộp muộn](weekly-stats.md#lệnh). Trang không có giờ nộp thì tính như trang ghi.
- Không ghi và nêu tên: học viên trùng tên, không có trong danh sách, hoặc hai dòng khác nhau. Nói cho Vinh tên đó là bạn nào ("Lan trên K12 là Nguyễn Hoa") thì Vinh nhớ, và ghi luôn dòng đã gửi trong 14 ngày.
- Thầy cô nói bạn đã làm (bằng tài khoản khác), hoặc bạn gửi ảnh K12 không có số câu đúng, thì tính là hoàn thành; danh sách đủ cả lớp mà không thấy bạn thì ảnh đó không tính.
- Điểm giáo viên tự gõ không bị ghi đè; bản gửi lại thay bản cũ.
- Bạn có tên mà danh sách để trống là chưa làm. Bạn không có tên thì Vinh chưa biết, trừ khi người gửi ghi "đủ cả lớp".
- Ảnh tự gửi không liên quan (3 ngày gần đây không hỏi, không nhắc K12/web, không có mã lớp) bị bỏ qua; ảnh không phải danh sách kết quả (như danh sách lớp chỉ có tên) cũng vậy, trừ khi người gửi nói đó là K12/web.
- Nhận .xlsx, .csv. File .xls cũ, hỏng hoặc có mật khẩu: nhờ gửi lại.
- Ở "nháp" vẫn ghi điểm.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `fridayAt` / `sundayAt` / `mondayAt` | 19:30 / 20:00 / 05:30 | Ba giờ hỏi |
| `closesAt` | 20:00 | Giờ chốt chủ nhật |
| `repeatMinutes` / `giveUpMinutes` | 60 / 120 | Hỏi lại (ít nhất 60) và thôi chờ |
| `ownerAfterMinutes` | 60 | Sau bao lâu báo chủ trung tâm |
| `coordinatorName`, `ownerName` | (tên) | Cách gọi trong tin |
| `coordinatorId`, `ownerId` | trống | Tài khoản Zalo để gắn thẻ, đặt bằng lệnh trên máy chủ ([server](../server.md#day-to-day)) |
| `maxPictures` / `maxFileKb` / `maxRows` / `maxPasteChars` | 6 / 512 / 300 / 30000 | Giới hạn mỗi lần |
