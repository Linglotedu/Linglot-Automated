# Sổ tay của Vinh / Vinh's notebook (notebook)

Vinh chưa rõ thì hỏi đúng người và đợi; được dặn thì làm theo; nhớ cách xưng hô; hẹn nhắc thì nhắc; việc chưa làm được thì ghi lại. Ban quản lý xem ở trang **Sổ tay**.

Quy định: Điều 9.3, 12.4.

## Khi nào chạy

- Hỏi: câu cho cùng một người gộp trong 2 phút. Chuyện lớp vào nhóm giáo viên, việc của ban quản lý vào nhóm điều hành.
- Chưa trả lời: nhắc lại sau 3 giờ làm việc, rồi 09:00 hôm sau, sau đó báo nhóm điều hành một lần. Không hỏi từ 22:30 đến 07:00.
- Hẹn nhắc: một lần hoặc lặp (ngày, thứ 2–6, tuần, tháng). Không nói giờ thì 08:00. Máy tắt thì nhắc muộn và nói rõ.
- Tóm tắt nhóm đông tin: nhiều nhất một lần một ngày, thêm lần nữa khi rất nhiều tin mới.

## Lệnh

Nói tự nhiên. Trả lời câu Vinh hỏi không cần mã.

- "hỏi cô Lan giúp chị tuần sau B1.9 có thi không" (ask Ms Lan …).
- "nhắn nhóm giáo viên B1.9 mai họp 19h" (tell the B1.9 teachers …): không chờ trả lời.
- "lớp B1.9 nhắc bài lúc 20h thôi" (remind B1.9 at 20:00).
- "gọi chị là chị Hoa nhé" (call me …); phụ huynh được dặn cách gọi mình và tên ở nhà của con.
- "mai 8h nhắc cô gọi phụ huynh bạn Minh" (remind me at 8 …); "em đang hẹn nhắc gì?", "bỏ lời nhắc đó" (my reminders; cancel it).
- "em nhớ gì về lớp B1.9?", "bỏ cái dặn hôm qua" (what do you remember; forget it).
- Ban quản lý: "em đang vướng những gì?" (what is pending).

## Lưu ý

- Cài đặt đổi được bằng lời:

| Việc | Ai |
|---|---|
| Giờ nhắc bài tối (16:00–21:00), hỏi lại lần hai, nhắc từng loại bài | giáo viên, trợ giảng của lớp; ban quản lý |
| Số phút nhắc lịch học (10–180), báo khi em vắng im lặng (3–60), tạm không nhắc một bạn | như trên |
| Số phút nhắc gửi link (3–60), nhắc báo cáo buổi học | ban quản lý |

- Không đổi được bằng lời: chi phí, khóa, quyền, việc phải duyệt, chế độ, dừng gửi, giờ im lặng.
- Trái ý nhau: ban quản lý hơn giáo viên, giáo viên hơn trợ giảng.
- Không nhớ chuyện tiền, sức khỏe, gia đình, nhận xét học viên. Nhận xét của nhân viên không bao giờ sang nhóm gia đình.
- Điều nhân viên nói mà chưa làm được thì giữ cho lớp 60 ngày; lần hiểu nhầm được sửa giữ 180 ngày.
- Không nhận ra câu trả lời thì câu hỏi vẫn mở; trích câu hỏi hoặc gắn thẻ Vinh là chắc nhất.
- Ở "nháp": câu hỏi, tin nhắn hộ là bản nháp, không hẹn nhắc; lời dặn vẫn được làm theo.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `batchMinutes` | 2 | Gộp câu hỏi |
| `followUpAfterMinutes` / `nextDayAt` / `escalateAfterMinutes` | 180 / 09:00 / 180 | Nhắc lại, hôm sau, báo lên |
| `nightFrom` / `nightTo` | 22:30 / 07:00 | Không hỏi |
| `summaries` | bật | Tóm tắt nhóm |

Cho người viết mã: `pack.notebook` (`packs/linglot/features/notebook/engine.ts`).
