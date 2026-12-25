# Sổ tay của Vinh / Vinh's notebook (notebook)

Vinh chưa rõ thì hỏi đúng người và đợi; nhớ cách xưng hô; hẹn nhắc thì nhắc; lần bị sửa, lời dặn đổi cách làm và việc chưa làm được thì ghi vào danh sách vấn đề. Vinh không tự đổi cách làm của mình: có người duyệt ở trang **Sổ tay** thì mới theo.

Quy định: Điều 9.3, 12.4.

## Khi nào chạy

- Hỏi: câu cho cùng một người gộp trong 2 phút. Chuyện lớp vào nhóm giáo viên, việc của ban quản lý vào nhóm điều hành.
- Chưa trả lời: nhắc lại sau 3 giờ làm việc, rồi 09:00 hôm sau, sau đó báo nhóm điều hành một lần. Không hỏi từ 22:30 đến 07:00.
- Hẹn nhắc: một lần hoặc lặp (ngày, thứ 2–6, tuần, tháng). Không nói giờ thì 08:00. Máy tắt thì nhắc muộn và nói rõ.

## Lệnh

Nói tự nhiên. Trả lời câu Vinh hỏi không cần mã.

- "hỏi cô Lan giúp chị tuần sau B1.9 có thi không" (ask Ms Lan …).
- "nhắn nhóm giáo viên B1.9 mai họp 19h" (tell the B1.9 teachers …): không chờ trả lời.
- "lớp B1.9 nhắc bài lúc 20h thôi" (remind B1.9 at 20:00).
- "gọi chị là chị Hoa nhé" (call me …); phụ huynh được dặn cách gọi mình và tên ở nhà của con.
- "mai 8h nhắc cô gọi phụ huynh bạn Minh" (remind me at 8 …); "em đang hẹn nhắc gì?", "bỏ lời nhắc đó" (my reminders; cancel it).
- "gọi chị là chị Hoa nhé", "Nam dạy B2.2 là thầy nhé" (how to call me, or a colleague): nhớ ngay, dùng cả trong tin gửi gia đình. Chưa ai nói là cô hay thầy thì tin tự động gọi "Cô (Thầy) ơi", không kèm tên.
- "em nhớ gì về lớp B1.9?", "bỏ cái dặn hôm qua" (what do you remember; forget it).
- Ban quản lý: "em đang vướng những gì?" (what is pending).

## Danh sách vấn đề

| Loại | Khi nào ghi |
|---|---|
| Trả lời sai | nhân viên sửa Vinh |
| Đề nghị đổi cách làm | lời dặn không phải một cài đặt trong bảng dưới |
| Chưa làm được, thiếu dữ liệu, góp ý, vấn đề | Vinh tự ghi |
| Nhờ mà chưa làm được | một công cụ không làm được việc được nhờ; tự xong nếu làm được trong một giờ |

- Mỗi việc có số lần, đoạn tin lúc đó, lớp, người nhờ. Lặp lại thì chỉ tăng số lần.
- Trên trang **Sổ tay**: "Cho Vinh làm theo" biến một mục thành lời dặn có hiệu lực (sửa lại câu chữ được); "Chép cho người làm phần mềm" lấy cả danh sách, đã bỏ tên; đổi tình trạng, báo lại người đã nhờ.
- Sửa Vinh trong một cuộc nói chuyện thì Vinh làm đúng ngay ở cuộc đó, còn về sau thì phải duyệt.

## Lưu ý

- Cài đặt đổi được bằng lời:

| Việc | Ai |
|---|---|
| Giờ nhắc bài tối (16:00–21:00), hỏi lại lần hai, nhắc từng loại bài | giáo viên, trợ giảng của lớp; ban quản lý |
| Số phút nhắc lịch học (10–180), báo khi em vắng im lặng (3–60), tạm không nhắc một bạn | như trên |
| Số phút nhắc gửi link (3–60), nhắc báo cáo buổi học | ban quản lý |

- Trước khi đổi, Vinh so lại cài đặt với lời dặn: không đúng việc được dặn thì không đổi, ghi vào danh sách. Phần cài đặt chưa làm được ("trừ hôm lớp thi") thì nói rõ là chưa làm được, và ghi vào danh sách.
- Không đổi được bằng lời: chi phí, khóa, quyền, việc phải duyệt, chế độ, dừng gửi, giờ im lặng.
- Trái ý nhau: ban quản lý hơn giáo viên, giáo viên hơn trợ giảng.
- Không nhớ chuyện tiền, sức khỏe, gia đình, nhận xét học viên. Nhận xét của nhân viên không bao giờ sang nhóm gia đình.
- Không nhận ra câu trả lời thì câu hỏi vẫn mở; trích câu hỏi hoặc gắn thẻ Vinh là chắc nhất.
- Ở "nháp": câu hỏi, tin nhắn hộ là bản nháp, không hẹn nhắc; cài đặt đổi theo lời dặn vẫn có hiệu lực.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `batchMinutes` | 2 | Gộp câu hỏi |
| `followUpAfterMinutes` / `nextDayAt` / `escalateAfterMinutes` | 180 / 09:00 / 180 | Nhắc lại, hôm sau, báo lên |
| `nightFrom` / `nightTo` | 22:30 / 07:00 | Không hỏi |

Cho người viết mã: `pack.notebook` (`packs/linglot/features/notebook/engine.ts`).
