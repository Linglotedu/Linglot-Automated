# Sổ nhóm Zalo / Group registry (group-registry)

Biết mỗi nhóm Zalo là gì (nhóm chính, giáo viên, riêng, 1-1) và giữ danh sách học viên, để tin không vào nhầm nhóm.

Quy định: BS-1 §2, §3, §14.

## Khi nào chạy

- Đồng bộ nhóm: khi Zalo kết nối, mỗi 6 giờ, khi nhóm thay đổi.
- 06:00: đọc danh sách lớp từ file.
- Nhóm chưa rõ: hỏi gộp ở nhóm điều hành; nhóm không đoán được hỏi lúc 18:00, nhiều nhất 7 ngày một lần.

## Lệnh

Ban quản lý, trong nhóm điều hành:

- "thêm nhóm lớp B1.9", "bỏ nhóm B1.9 Nguyễn An" (remove the group).
- "ngừng nhắn nhà Minh lớp B1.9" (stop writing).
- "An nghỉ luôn, thêm bạn Gia Hân", "nhập danh sách B2.2" (import list).

## Lưu ý

- Nhận theo tên ngay: `<lớp> NHÓM CHÍNH`, `GV <lớp>`, `<lớp>. <tên>` (riêng), `1-1`. "GV LINGLOT ONLINE": Vinh không tự nhắn (trừ tin điểm danh). Lời người nói thắng tên.
- Nhóm đổi tên sang lớp hay bạn khác: ngừng gửi và hỏi. Trả lời bằng lời hoặc "#G7 đúng / sai / là <tên> / giữ / đóng".
- Tên học sinh khớp từ 90 % thì nhận, 60–90 % thì hỏi.
- **Lớp kèm 1-1** gọi bằng tên học viên, “Minh Anh 1-1”. Nói tới là có lớp: học viên là bạn đó, hai nhóm mang tên bạn thuộc lớp đó. Không có bảng thứ 6, chấm tay luân phiên, kèm bù, nhắc thi và học phí theo buổi.
- Vào nhóm giáo viên là giáo viên của lớp: xem [nhân viên và vai trò](staff.md).
- Danh sách: lần đầu áp dụng ngay; lần tự đọc sau thấy khác thì chờ duyệt (#A). Họ, đệm viết tắt trong file (“Ng Gia Hân”) vẫn là bạn Nguyễn Gia Hân.
- Bạn nghỉ chuyển xuống cuối tab, ghi ngày.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `syncEveryHours` | 6 | Chu kỳ đồng bộ |
| `apply`, `confirm` | 0.9, 0.6 | Mức khớp tên để nhận, để hỏi |
| `confirmAt`, `maxConfirmPerDay` | 18:00, 10 | Giờ và số mục tin hỏi |
| `rosterImportAt` | 06:00 | Giờ đọc danh sách |
| `sheets`, `names` | | Chỉ xem |
