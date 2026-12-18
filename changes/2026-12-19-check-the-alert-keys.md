---
kind: core
---
Kênh báo động Telegram nay được kiểm tra thật, không chỉ xem đã có khoá hay chưa:
- Trình cài đặt và mục Cài đặt từ chối khoá dán nhầm chỗ (ví dụ mã bot Telegram dán vào ô khoá Gemini) và nói rõ nó giống khoá nào. Bấm Enter để bỏ qua thì cửa sổ ghi rõ là đã bỏ qua.
- Cuối lần cài, và mỗi khi lưu một khoá Telegram ở mục Cài đặt, bot gửi một tin thử tới Telegram của Tri và báo kết quả. Mục Cài đặt có thêm nút "Gửi thử báo động".
- Trang Trạng thái có thêm đèn "Báo động Telegram": chưa cài, không gửi được (kèm lỗi), hay đang chạy (kèm lần cuối gửi được).
- Cảnh báo nghiêm trọng gửi không được (mạng hay Telegram trục trặc) được gửi lại sau 1, 5, 15, 60 phút rồi mỗi giờ, trong một ngày, kể cả sau khi bot khởi động lại.
Lý do: một khoá dán sai trước đây làm mọi báo động mất lặng lẽ, không ai biết.
<!-- en -->
The Telegram alert channel is now really tested, not just checked for a stored key:
- The installer and Settings refuse a key pasted into the wrong place (for example the Telegram bot token in the Gemini box) and say which key it looks like. Pressing Enter to skip now says that the key was skipped.
- At the end of the install, and whenever a Telegram key is saved in Settings, the bot sends one test message to Tri's Telegram and shows the result. Settings has a new "Send a test alert" button.
- The Status page has a new "Telegram alerts" light: not set up, not getting through (with the error), or working (with when it last got through).
- A critical alert that could not be sent (network or Telegram trouble) is sent again after 1, 5, 15 and 60 minutes, then hourly, for a day, also after the bot restarts.
Why: a mis-pasted key used to make every alert disappear silently, with nobody aware.
