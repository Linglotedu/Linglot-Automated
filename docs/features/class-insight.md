# Tình hình lớp / Class insight (class-insight)

Ban quản lý, chuyên môn, giáo viên hỏi tình hình lớp, xem file lớp, thu hồi tin Vinh gửi. Không gửi gì cho gia đình.

Quy định: Điều 7.1, 12.2.

## Khi nào chạy

Khi có người hỏi. Ban quản lý, chuyên môn xem mọi lớp; giáo viên, trợ giảng xem lớp mình. Hỏi trong nhóm gia đình: trả lời qua tin
riêng.

## Lệnh

- "lớp nào đang chậm" (which classes are behind), "tuần này ổn không" (week summary): ban quản lý, chuyên môn.
- "lớp B2.2 tuần này thế nào", "bạn An lớp B1.9 nộp bài chưa" (how is B2.2).
- "nhắc giáo viên lớp B2.2" (remind the teacher): ban quản lý.
- "em vừa gửi gì vào nhóm B1.9", "thu hồi tin đó" (unsend that).
- "ghim giúp anh: mai 19h họp nhé" (pin this), ở nhóm giáo viên, nhóm vận hành.

Hồ sơ lớp đang nói tới được mở sẵn (`class.open`, `student.open`, `sheet.open`, `zalo.open`, `zalo.sent`); trong đó có bài nhận hôm
nay và hôm qua của từng bạn, kèm giờ, và tin Vinh gửi các nhà hôm nay, tin nào không chắc đã tới thì ghi rõ.

## Lưu ý

- **Đang chậm**: phần bài đã nộp (tính bài đến hạn hoặc sắp đến hạn) dưới mức, hoặc lớp có học trong tuần mà chưa có kế hoạch. Bạn
  tạm dừng nhắc hay được gia hạn không tính thiếu. Chỉ nêu sự việc, không nhận xét.
- `staff.remind` nhắc thống kê chờ duyệt và tin phụ huynh chờ trả lời (không gồm kế hoạch tuần); đọc lại câu sẽ gửi, chờ đồng ý. Cùng
  một việc chỉ nhắc một lần một ngày.
- `sheet.edit` (sửa ô trong file lớp): chỉ ban quản lý; không ghi đè công thức, trả lại được.
- `zalo.unsend` chỉ thu hồi tin của chính Vinh, trong hạn của Zalo; giáo viên, trợ giảng chỉ ở nhóm lớp mình. Một lần
  gửi gồm lời, ảnh, file thì thu hồi hết, câu trả lời khác gửi cùng phút thì giữ nguyên; phần Zalo không cho thu hồi thì Vinh nói rõ. Thu hồi câu Vinh báo
  “đã gửi vào nhóm …” là thu hồi cả bài đã gửi vào nhóm đó. Ghi chú đã ghim cũng vậy.
- `zalo.pin` ghim đúng lời được đưa lên đầu chính nhóm đang nói, không hỏi lại. Không ghim trong nhóm gia đình, nhóm chính, GV LINGLOT ONLINE. Nhóm
  không cho ghim thì lời đó thành tin thường và Vinh nói vậy.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `progress.behindBelow` | 0.7 | Dưới mức này là đang chậm |
| `progress.horizonDays` | 3 | Tính cả bài đến hạn trong số ngày tới |
