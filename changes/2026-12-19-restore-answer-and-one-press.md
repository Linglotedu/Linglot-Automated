---
kind: core
---
Sau khi bấm Khôi phục, trang luôn báo rõ kết quả (đã khôi phục, hoặc không thành công) và bước tiếp theo, thay vì dòng "Có lỗi trong Bảng điều khiển". Trong lúc bot khởi động lại, mọi trang ghi "Bot đang khởi động lại". Nút Khôi phục và Chuyển máy mờ đi khi đã bấm, và bấm lần hai trong lúc đang làm chỉ được báo chờ, không chạy lần nữa. Thiếu mật khẩu thì trang báo ngay mà bot không dừng.
Lý do: bấm hai lần trước đây có thể cắt ngang lần khôi phục đầu và báo sai nguyên nhân, đúng lúc cô đang một mình ở máy mới.
<!-- en -->
After pressing Restore, the page always states the outcome (restored, or failed) and the next step, instead of "Something went wrong in the dashboard". While the bot restarts, every page says "The bot is restarting". The Restore and Move buttons grey out once pressed, and a second press while one runs is only told to wait; it does not run again. A missing password is reported at once without stopping the bot.
Why: a double press could cut the first restore short and report the wrong cause, right when she is alone at the new computer.
