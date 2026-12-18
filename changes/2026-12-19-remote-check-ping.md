---
kind: feature
---
Thêm "kiểm tra từ xa" (healthchecks.io), không bắt buộc. Khi bot chạy bình thường, cứ 5 phút máy gửi một tín hiệu "còn sống" tới một đường dẫn bí mật. Khi máy tắt, ngủ, mất mạng, dịch vụ bị tắt, bot dừng hay Zalo mất kết nối quá 20 phút, tín hiệu ngừng và healthchecks.io báo cho Tri. Đường dẫn được hỏi khi cài (không bắt buộc) và nhập được ở mục Cài đặt; nó được cất mã hoá như các khoá khác, không bao giờ ghi vào nhật ký. Khi lưu, bot gửi thử một tín hiệu và báo kết quả. Không thêm thư viện nào.
Lý do: trước đây khi máy tắt hay mất mạng thì không ai được báo, vì mọi cách báo đều chạy trên chính máy đó.
<!-- en -->
Adds an optional "remote check" (healthchecks.io). While the bot runs normally, the computer sends an "alive" signal to a secret URL every 5 minutes. When the computer is off, asleep or offline, the service is stopped, the bot stops, or Zalo has been disconnected for more than 20 minutes, the signals stop and healthchecks.io tells Tri. The installer asks for the URL (optional), and it can be entered under Settings; it is stored encrypted like the other keys and never written to a log. When it is saved, the bot sends one test signal and shows the result. No new library is added.
Why: until now nobody was told when the computer was off or offline, because every way of telling ran on that same computer.
