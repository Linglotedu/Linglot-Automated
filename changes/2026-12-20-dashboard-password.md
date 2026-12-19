---
kind: core
---
Bảng điều khiển nay có mật khẩu. Đặt mật khẩu ở mục Cài đặt, phần “Mật khẩu Bảng điều khiển”; sau đó mở được Bảng
điều khiển từ trình duyệt bất kỳ đến được máy và đăng nhập (giữ đăng nhập 30 ngày). Sai mật khẩu 5 lần thì tạm khoá
15 phút. Quên mật khẩu: trên chính máy chạy bot, chạy `node bot.mjs admin reset-password` để lấy mã một lần (15 phút),
rồi bấm “Quên mật khẩu?” trên trang đăng nhập. Biểu tượng trên màn hình nền vẫn mở được như trước, nhưng chỉ trên chính
máy đó, nên máy đang cài không bị khoá ngoài. Đổi mật khẩu sẽ đăng xuất mọi trình duyệt khác.
<!-- en -->
The dashboard now has a password. Set it under Settings, “Dashboard password”; then the dashboard opens from any browser
that can reach the computer, after signing in (a sign-in lasts 30 days). Five wrong passwords pause signing in for 15
minutes. Forgot it: on the bot's own computer run `node bot.mjs admin reset-password` for a one-time code (15 minutes),
then press “Forgot the password?” on the sign-in page. The desktop icon still opens the dashboard as before, but only
on that computer, so the installed machine is never locked out. Changing the password signs every other browser out.
