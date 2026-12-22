# Nhân viên và chuyên môn / Staff and heads of level (staff)

## Mục đích

Vinh biết ai làm gì để hỏi đúng người: chuyên môn của mỗi trình độ hoặc lớp, ai là nhân viên, mỗi người làm giờ nào. Các tính năng
khác dùng việc này để chọn người nhận (bài tập: TA rồi GV; giảng dạy, tiến độ: GV rồi chuyên môn, chưa có thì BQL; học phí, khiếu
nại, quy định: BQL). Mỗi sáng Vinh ghi lại nhân viên nào chưa nhận được tin nhắn riêng (thường vì chưa kết bạn với tài khoản), để
tin buổi sáng nhắc BQL.

GV và TA của từng lớp đặt ở [lịch học các lớp](classes-timetable.md), không ở đây.

## Ai dùng

Ban quản lý và quản trị viên, trong nhóm điều hành, nhóm thử nghiệm hoặc tin riêng. Người khác yêu cầu thì được trả lời lịch sự
là ai làm được.

## Khi nào chạy

- Khi có người yêu cầu (xem Lệnh).
- 08:00 mỗi sáng (`reachabilityAt`): nhân viên nào có tin nhắn riêng không gửi được trong 7 ngày qua và chưa nhận được tin nào sau
  đó thì vào danh sách "chưa nhận được tin nhắn riêng". Tin bị giữ vì chế độ thử của máy không tính. Bot tắt lúc 08:00 thì chạy bù
  trong 12 giờ.

## Theo quy định nào

Giờ làm mặc định 06:00–23:30. Zalo không cho biết ai đã kết bạn với tài khoản, nên tin riêng không gửi được là dấu hiệu.

## Lệnh

Nói tự nhiên ("Vinh ơi cho cô Hạnh làm chuyên môn B2 nhé"); Vinh đọc lại một lần thành câu rõ ràng, BQL đồng ý là làm.
Chỉ BQL và admin.

| Việc | Tiếng Việt | English |
|---|---|---|
| Chuyên môn một trình độ / một lớp | "chuyên môn B2 là cô Hạnh", "chuyên môn lớp B2.2 là cô Hạnh" | "head of B2 is Ms Hanh" |
| Bỏ chuyên môn | "bỏ chuyên môn B2 cô Hạnh" | "remove head of B2 Ms Hanh" |
| Thêm / bỏ vai trò nhân viên | "thêm nhân viên cô Lan", "bỏ nhân viên cô Lan" | "add staff Ms Lan" |
| Giờ làm | "giờ làm cô Lan 8h-21h" | "working hours of Ms Lan 8:00-21:00" |
| Danh sách (chỉ xem) | "danh sách nhân viên (lớp B2.2)", "lớp B2.2 có những ai dạy" | "staff list (class B2.2)" |

- **Tên người**: tìm trong thành viên nhóm giáo viên và nhóm điều hành; trong nhóm lớp chỉ người đã có vai trò nhân viên, nên phụ
  huynh đổi tên giống giáo viên không bao giờ được chọn. Tên trùng thì Vinh liệt kê và hỏi là người nào. Bản xem trước ghi tên và 4
  ký tự cuối mã Zalo.
- **Chuyên môn của một lớp**: chuyên môn riêng của lớp, rồi của trình độ, rồi chung; không có ai thì BQL.
- Danh sách nhân viên là lệnh chỉ xem nên gõ sai vẫn chạy; lệnh đổi không bao giờ chạy theo đoán.

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/staff/` (`staff-preview`, `staff-list`…), theo `language.control`. Ví dụ danh sách:

```
Nhân viên lớp B2.2:
- Cô Hạnh: chuyên môn trình độ B2; giờ làm 06:00–23:30
- Cô Lan: GV B2.2; giờ làm 13:00–21:30; chưa nhận được tin nhắn riêng của Linglot từ 21/12
```

## Duyệt

Mỗi thay đổi cần ban quản lý duyệt: mã #A trong nhóm điều hành ("#A1 ok" / "#A1 không"), hết hạn sau `commands.approvalHours` (24
giờ); trong hội thoại, lời đồng ý của chính BQL sau câu đọc lại là đủ. Mọi thay đổi hoàn tác được bằng lệnh ngược lại.

## Chế độ

Bắt đầu ở "nháp": trả lời bản xem trước kèm "(Chế độ thử)", không đổi gì; kiểm tra lúc 08:00 vẫn chạy. "Cần duyệt" và "tự động" như
nhau. Tính năng không gửi gì ra ngoài nhóm điều hành, nên bật sớm.

## Có thể sai ở đâu

- **Không tìm thấy người**: người đó phải ở trong nhóm giáo viên hoặc nhóm điều hành.
- **Nhân viên chưa kết bạn với tài khoản**: Zalo từ chối tin riêng; sáng hôm sau người đó có trong danh sách.
- Vai trò cũng đổi được ở Bảng điều khiển (Cài đặt, "Người và vai trò"); danh sách đọc cả hai.

**Nhóm giáo viên.** Ai ở trong nhóm giáo viên của lớp là giáo viên của lớp đó, không cần khai báo; rời nhóm thì thôi.

## Tắt

Đặt chế độ của "staff" về "tắt" ở mục Tính năng. Vai trò và giờ làm đã đặt vẫn giữ, các tính năng khác vẫn dùng.

## Cài đặt

Phạm vi `staff`, sửa được ở Cài đặt, "Sửa cài đặt":

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `reachabilityAt` | 08:00 | giờ kiểm tra tin nhắn riêng |
| `defaultHours` | 06:00–23:30 | giờ làm của người chưa đặt giờ riêng |
