---
kind: core
---
Sau khi khôi phục từ bản sao lưu, tin hẹn giờ (tin đã duyệt được giữ tới sáng) nào đã tới giờ trước lúc khôi phục sẽ bị
bỏ thay vì gửi lại lần nữa, vì có thể nó đã được gửi rồi. Bot nói trong nhóm điều hành và bản tóm tắt khôi phục đếm số
tin đó. Tin chưa tới giờ vẫn được giữ và gửi như thường.
<!-- en -->
After a restore from a backup, a held message (an approved broadcast kept until the morning) that was due before the
restore is dropped instead of being sent a second time, because it may already have gone out. The bot says so in the
control group and the restore summary counts it. Held messages that are not due yet stay and go out as usual.
