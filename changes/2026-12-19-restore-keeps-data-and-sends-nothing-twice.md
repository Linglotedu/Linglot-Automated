---
kind: core
---
Trước khi khôi phục từ trang Bảo trì, bot tự lưu dữ liệu hiện tại thành tệp linglot-truoc-khoi-phuc-….tar.gz và nói tên tệp đó, nên chọn nhầm bản vẫn quay lại được. Sau mỗi lần khôi phục, lần chạy đầu tiên bỏ mọi tin còn chờ gửi trong bản cũ, dừng các đợt gửi hàng loạt, không chạy bù việc đã qua giờ và bỏ hẹn giờ đã qua, rồi báo số lượng trong một cảnh báo.
Lý do: bản cũ không biết những tin đã gửi sau lúc sao lưu, nên trước đây có thể gửi trùng; thà mất một tin còn hơn gửi hai lần.
<!-- en -->
Before a restore from the Maintenance page, the bot keeps the current data as a file linglot-truoc-khoi-phuc-….tar.gz and names it, so a wrong choice can be undone. After every restore, the first start drops every message still waiting in the old copy, stops broadcasts, does not catch up on past-due jobs and drops past timers, then reports the counts in one alert.
Why: the old copy does not know what was sent after the backup was made, so messages could go out twice; losing one is better than sending it twice.
