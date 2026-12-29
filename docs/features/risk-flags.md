# Học viên đang theo dõi / Risk flags (risk-flags)

Vinh đánh dấu học viên có dấu hiệu tụt lại và báo người phụ trách; gia đình không nhận tin.

Quy định: BS-1 §12; Điều 3.2, 7.1, 11.5, 12.2.

## Khi nào chạy

Khi có báo cáo buổi học, khi chốt tuần (chủ nhật 20:00), khi có điểm hoặc bài được chấm.

| Dấu hiệu | Điều kiện |
|---|---|
| Vắng | ít nhất 3 trong 4 buổi gần nhất, tính cả nghỉ có phép |
| Thiếu bài | ít nhất 2 trong 4 tuần đã chốt gần nhất còn thiếu |
| Điểm giảm | Workbook giảm 3 tuần liền, tổng từ 1 điểm, hoặc TAK12 tụt từ 1 mức |
| Không làm bài | một tuần đã chốt không nộp gì; tuần sau vẫn vậy thì báo quản lý lần nữa |
| Cần giáo viên tự kiểm tra | bài ở nhà cao hơn hẳn trên lớp, hoặc giống bạn khác cả câu sai |

## Lệnh

Giáo viên, trợ giảng (lớp mình), chuyên môn, ban quản lý.

- "lớp B2.2 có bạn nào đáng lo không" (flagged students in B2.2)
- "đã nhắc Minh rồi" (I reminded Minh)
- "bỏ theo dõi Minh" (stop watching Minh)

## Lưu ý

- Các dấu của mọi lớp gộp thành một tin vào nhóm vận hành, gửi khi đã 2 phút không có thêm dấu nào; dấu đóng trước đó thì không báo. Bạn
  hai tuần liền không nộp thì tin không kể thêm "thiếu bài".
- "Cần giáo viên tự kiểm tra" chỉ vào nhóm giáo viên, không kết luận gì. Câu hỏi này chờ lúc thích hợp (BS-8): ngoài giờ yên lặng và
  ngày nghỉ, cách tin gần nhất vào nhóm ít nhất 1 giờ, mỗi lớp một câu một lần; dấu đóng trước đó thì không hỏi.
- Tự đóng sau 3 tuần ổn, không báo ai. "Không làm bài" đóng khi bài được nộp.
- Bài tuần được cho tạm dừng, được miễn hoặc được nộp muộn không tính là thiếu. Tuần còn ảnh chưa xếp được vào bài nào thì không tính thiếu.
- Tắt [thống kê tuần](weekly-stats.md) thì không có chốt tuần, nên các dấu theo tuần không chạy.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `window` | 4 | Số tuần đã chốt nhìn lại |
| `absent.lastSessions` / `min` / `countExcused` | 4 / 3 / true | Vắng |
| `missingWork.min` / `excuseNotices` | 2 / true | Thiếu bài |
| `falling.weeks` / `minDrop` / `minLevels` | 3 / 1 / 1 | Điểm giảm |
| `checkOwnWork.gapSteps` / `sameMinItems` / `sameMinWrong` | 2 / 8 / 2 | Cần kiểm tra |
| `autoCloseWeeks` | 3 | Số tuần ổn thì tự đóng |
