---
kind: core
---
Tài khoản Linglot giờ hiểu lệnh viết tự nhiên và nói như anh Vinh.

- Viết tự nhiên: "Vinh ơi hôm nay gửi mấy tin rồi", "nhắn lớp B1.7 với B2.2 là mai nghỉ nhé", "tạm dừng hết đi", không dấu hay tiếng Anh đều được. Lệnh gõ đúng vẫn chạy ngay như cũ; chỉ tin không khớp lệnh nào mới hỏi AI loại nhanh. Lệnh chỉ để xem: AI chắc từ 0,85 thì làm luôn, từ 0,6 thì hỏi "Ý cô là…? Trả lời 'đúng'". Lệnh gửi, hủy, dừng, đổi gì đó thì không bao giờ tự làm: tài khoản đọc lại đúng lệnh ("Cô muốn: gửi các nhóm B1.7, B2.2: …") và chỉ làm khi chính người đó trả lời "đúng", rồi vẫn qua duyệt #A và giai đoạn thử như lệnh gõ tay. Nội dung cần gửi luôn giữ nguyên văn. Không có AI (chưa có khoá, hết ngân sách, lỗi, chậm) thì chạy như trước. Tắt được ở Cài đặt ("Hiểu lệnh viết tự nhiên").
- Gọi tài khoản: gắn thẻ @Linglot, trả lời tin của nó, nhắn riêng, hoặc tin có chữ "Vinh"/"Linglot" ở bất kỳ đâu; AI xét tin có nói với Vinh không (Vinh cũng là tên thành phố) và im lặng khi không. Trong nhóm điều hành, tin không gọi ai mà rõ ràng là một lệnh cũng được làm; chuyện trò thì im lặng. Chữ "bot" không còn là cách gọi.
- Tài khoản nói như Vinh: xưng "em", không tự gọi là bot. Tên và cách xưng sửa ở Cài đặt (mục persona). Ai hỏi thật lòng "em là bot à?" thì tài khoản không trả lời mà báo để anh Vinh tự trả lời. Trong 10 phút sau khi anh Vinh tự nhắn trong một cuộc trò chuyện, phần tự động không chen vào (trừ lệnh chỉ để xem trong nhóm điều hành).
- Khi đang chuẩn bị trả lời người vừa gọi, Zalo hiện "đang soạn tin…" (không tính vào giới hạn gửi, không hiện khi đang dừng gửi, ngoài nhóm được phép hay vào giờ yên lặng với phụ huynh).
- Mỗi lần AI hiểu lệnh được ghi lại (lệnh, độ chắc, kết quả; không ghi nội dung tin). Có bảng mới `intent_log`.

Lý do: Tri muốn cô Hà và ban quản lý cứ nhắn như nhắn cho người thật, còn tài khoản tự gọi đúng lệnh, với cùng mức an toàn.
<!-- en -->
The Linglot account now understands commands written naturally and speaks as Vinh.

- Natural language: "Vinh ơi hôm nay gửi mấy tin rồi", "nhắn lớp B1.7 với B2.2 là mai nghỉ nhé", "tạm dừng hết đi", without accents or in English. Exact commands still run at once as before; only a message no rule understood goes to the fast AI tier. Read-only commands run when the AI is at least 0.85 sure and are asked about ("Did you mean…? Reply 'correct'") from 0.6. Anything that sends, cancels, stops or changes something never runs on its own: the account reads back the exact command ("You want: send to groups B1.7, B2.2: …") and runs it only when the same person replies "correct", still behind the #A approval and the trial phase like a typed command. Words to send are kept verbatim. Without the AI (no key, budget used up, errors, timeouts) everything works as before. It can be switched off in Settings ("Understand commands written naturally").
- Calling the account: tag @Linglot, reply to it, write to it directly, or write "Vinh"/"Linglot" anywhere in a message; the AI judges whether the message speaks to Vinh (Vinh is also a city) and stays silent when not. In the control group an untagged message that is plainly a command is done too; chat gets silence. "Bot" is no longer an address word.
- The account speaks as Vinh: it says "em" and never calls itself a bot. Name and form of address are settings (scope persona). A sincere "are you a bot?" is not answered: the account stays silent and raises an alert so Vinh answers himself. For 10 minutes after Vinh typed in a conversation himself, the automated side stays out of it (except read-only commands in the control group).
- While preparing an answer to someone who called it, Zalo shows "typing…" (not counted against send limits; not shown while sending is stopped, outside the allowed threads, or toward families in quiet hours).
- Each AI resolution is recorded (command, confidence, outcome; never the message text) in a new table `intent_log`.

Why: Tri wants cô Hà and the management to write to the account as to a person, with the account choosing the right command and the same safety.
