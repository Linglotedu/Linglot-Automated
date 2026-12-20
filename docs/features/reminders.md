# Nhắc lịch học / Lesson reminders (reminders)

## Mục đích

Trước mỗi buổi học 30 phút, Vinh nhắc nhóm chính của lớp một câu. Mọi lớp, mọi buổi.

## Ai dùng

- Học sinh và phụ huynh trong nhóm chính: nhận câu nhắc.
- Ban quản lý: nhận cảnh báo khi lớp không có đúng một nhóm chính đã xác nhận.

## Khi nào chạy

- Mỗi phút bot xem các buổi học sắp tới trong lịch của lớp. Đến **30 phút trước giờ học** (`soonBeforeMin`) thì nhắc một lần,
  kể cả khi bot khởi động lại giữa chừng.
- Bot tắt lúc đó thì còn nhắc bù tới giờ học; đã vào giờ học thì bỏ, và tin buổi sáng nêu việc bị bỏ.
- Buổi đã hủy, đã đổi giờ hoặc nằm trong đợt nghỉ không được nhắc; buổi đổi giờ được nhắc theo giờ mới.

## Theo quy định nào

BS-1 (§4: tin này không phải xin duyệt; §6: 30 phút trước giờ học; §13: nguyên văn).

## Lệnh

Không có. Tính năng tự chạy.

## Tin nhắn mẫu

Mẫu nằm trong `packs/linglot/templates/reminders/`. Câu trong nhóm chính (`reminder-session-soon`), dùng đúng nguyên văn:

```
Các em nhớ lịch học hôm nay nhé!
```
```
Remember your lesson today!
```

## Duyệt

Không cần. Riêng ở chế độ "cần duyệt", bot hỏi trong nhóm điều hành trước (`reminder-approval`); không trả lời thì không đăng.

## Chế độ

- **Nháp (shadow, mặc định):** câu nhắc chỉ thành bản nháp.
- **Cần duyệt (confirm):** hỏi ban quản lý từng lần.
- **Tự động (auto):** tự đăng.
- **Tắt:** không làm gì.

## Có thể sai ở đâu

- **Lớp không có đúng một nhóm chính đã xác nhận:** không đăng gì, cảnh báo ban quản lý một lần mỗi ngày cho mỗi lớp.
- **Giờ học đổi mà lịch chưa đổi:** bot nhắc theo giờ trong lịch. Sửa giờ ở kế hoạch của lớp hoặc nhắn lệnh đổi lịch.
- **Giáo viên cũng tự nhắc:** Vinh vẫn gửi câu của mình.

## Tắt

Đặt chế độ của "reminders" về "tắt" ở mục Tính năng của Bảng điều khiển.

## Cài đặt

| Cài đặt | Mặc định | Ý nghĩa |
|---|---|---|
| `soonBeforeMin` | 30 | Số phút trước giờ học thì nhắc lớp; đặt riêng được cho từng lớp |

Đã bỏ: nhắc hạn nộp bài thứ 7 trong nhóm chính, nhắc tối hôm trước, nhắc trước 60 phút và giới hạn 4 tuần đầu của lớp mới.
