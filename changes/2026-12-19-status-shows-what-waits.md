---
kind: core
---
Lệnh "trạng thái" nay ghi thêm những gì bot đang chờ hay sắp làm: các mã #A chưa ai duyệt, tin gửi hàng loạt đang giữ
tới sáng (bao nhiêu nhóm, mấy giờ gửi), đợt gửi hàng loạt đang chạy (đã tới bao nhiêu nhóm) và việc đang dừng gửi.
Trang Trạng thái trên Bảng điều khiển có thêm phần "Đang chờ" với các mã #A, đợt gửi đang chạy và việc dừng gửi.
Trước đây "trạng thái" có thể ghi "0 tin chờ gửi" ngay trước khi một tin đã duyệt đi lúc 07:00.
<!-- en -->
The "status" command now also lists what the bot is waiting for or about to do: #A codes nobody has approved yet,
broadcasts held for the morning (how many groups, what time), broadcasts in progress (how many groups they have reached)
and a stop of sending. The Status page of the dashboard has a new "Waiting" part with the #A codes, the broadcasts in
progress and the stop. Before, "status" could say "0 messages waiting" just before an approved message went out at
07:00.
