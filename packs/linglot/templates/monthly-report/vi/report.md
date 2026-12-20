Báo cáo tháng {{month}} ({{from}} đến {{to}}{{#if partial}}, tính đến lúc này{{/if}}) theo Điều 17, 18. {{Me}} chỉ ghi những gì đã ghi nhận; không có số tiền nào trong báo cáo này.
{{#each gvs}}
GV{{#if name}} {{name}}{{/if}}{{#if classes}}, lớp {{classes}}{{/if}}:
- Buổi học: {{held}} đã dạy, {{cancelled}} hủy.
- Gửi link Zoom trễ: {{linkC}} đã xác nhận, {{linkP}} chờ xác nhận. Báo cáo buổi học trễ: {{reportC}} đã xác nhận, {{reportP}} chờ xác nhận.
- Kế hoạch tuần trễ: {{planC}} đã xác nhận, {{planP}} chờ xác nhận. Thống kê tuần trễ: {{statsC}} đã xác nhận, {{statsP}} chờ xác nhận.
- Việc khác ghi nhận: {{otherC}} đã xác nhận, {{otherP}} chờ xác nhận.
- Duyệt bài: {{batches}} lượt đã duyệt{{#if batches}}, trung bình {{avgHours}} giờ từ lúc có bài đến lúc duyệt{{/if}}. Lượt chấm tay: {{turnsDone}} xong trên {{turns}} lượt.
- Đợt kiểm tra đã xong: {{cycles}}. Học viên được theo dõi: {{raised}} mới, {{closed}} đã đóng. Tin phụ huynh còn chờ người trả lời: {{waiting}}.
{{/each}}
Cả trung tâm: {{totalHeld}} buổi đã dạy, {{totalCancelled}} buổi hủy; việc trễ {{totalLateC}} đã xác nhận, {{totalLateP}} chờ xác nhận; {{totalBatches}} lượt duyệt bài; lượt chấm tay {{totalTurnsDone}} xong trên {{totalTurns}}; {{totalCycles}} đợt kiểm tra xong; học viên được theo dõi {{totalRaised}} mới, {{totalClosed}} đã đóng; {{totalWaiting}} tin phụ huynh còn chờ.
{{#if aiKnown}}AI: đã dùng {{aiPercent}}% giới hạn của tháng.
{{/if}}{{#if aiUnknown}}AI: chưa có số liệu về phần giới hạn đã dùng.
{{/if}}Đạt đầu ra: chưa tính (chưa có định nghĩa).
“Chờ xác nhận” là việc ban quản lý chưa quyết; việc đã được bỏ qua thì {{me}} không tính.
