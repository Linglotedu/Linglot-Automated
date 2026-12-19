---
kind: core
---
Sửa các lỗi tìm thấy ở lần rà soát cuối của giai đoạn 0:

- Một yêu cầu đã được duyệt (ví dụ #A3) mà lúc đó tính năng của nó chưa tải được thì nay vẫn được thực hiện một lần khi tính năng chạy lại. Nếu lệnh không bao giờ chạy được nữa, bot báo rõ là chưa gửi gì và cần gõ lại lệnh.
- Khôi phục bản sao lưu mà bị lỗi giữa chừng không còn làm bot gửi lại các tin cũ trong bản sao lưu.
- Khi đang chạy thử bot với Zalo thật, bot thật không thể đăng nhập cùng lúc vào cùng tài khoản.
- Tệp khóa còn sót lại sau khi mất điện hoặc tắt máy không còn chặn bot mãi mãi: khởi động lại máy là đủ. Nếu bot bị từ chối khởi động quá nửa giờ, Telegram nhận một tin báo kèm cách xử lý.
- Khi máy chủ đăng nhập của Zalo trục trặc tạm thời, bot giữ phiên đăng nhập và tự thử lại, không đòi quét mã QR.
- Một tin chưa rời khỏi máy (mất mạng, không tìm thấy máy chủ) nay được gửi lại thay vì bị bỏ.
- Cập nhật không còn hỏng chỉ vì phần mềm diệt virus đang quét tệp mới: bot chờ và thử lại, và nếu vẫn không được thì nói rõ nguyên nhân.
- Bản sửa của trình khởi chạy nay luôn tới được máy đã cài, không cần ai đổi số phiên bản bằng tay.
- “Dừng gửi” nay bỏ luôn các tin gửi hàng loạt đang giữ tới sáng và liệt kê chúng, nên “tiếp tục gửi” không bao giờ gửi lại tin đã muốn dừng.
- “Dừng gửi” có tác dụng ngay cả khi Phòng điều khiển đang ở chế độ thử, và luôn trả lời thành tiếng.
- Việc đọc danh sách thành viên các nhóm riêng được chia nhỏ (vài nhóm mỗi 10 phút), để tài khoản Zalo không bị gọi dồn dập sau khi cài đặt.
- Bot không còn dừng khởi động với một lỗi khó hiểu khi lần ghi tệp trạng thái đầu tiên thất bại.
<!-- en -->
Fixes for the problems found in the final review of phase 0:

- A request that was approved (for example #A3) while its feature had not loaded now still runs once when the feature is back. If the command can never run again, the bot says clearly that nothing was sent and the command must be typed again.
- A restore that fails halfway no longer makes the bot send the old messages from the backup again.
- While a trial run of the bot uses the real Zalo, the real bot cannot sign in to the same account at the same time.
- A lock file left behind by a power cut or a shutdown no longer keeps the bot down for good: restarting the computer is enough. If the bot is refused for more than half an hour, Telegram gets a message saying what to do.
- When Zalo's sign-in servers have a passing problem, the bot keeps its session and tries again by itself instead of asking for a QR scan.
- A message that never left the computer (no network, server not found) is now sent again instead of dropped.
- An update no longer fails just because antivirus software is scanning the new files: the bot waits and tries again, and says what the cause likely is if it still cannot.
- Launcher fixes now always reach the installed computer, with nobody changing a version number by hand.
- “Stop sending” now also drops the broadcasts held until the morning and lists them, so “resume sending” never sends what someone meant to stop.
- “Stop sending” works even while the control room is in trial mode, and always answers aloud.
- Reading the members of private groups is spread out (a few groups every 10 minutes), so the Zalo account is not hit with a burst of calls after an install.
- The bot no longer stops starting with an unclear error when its first status file write fails.
