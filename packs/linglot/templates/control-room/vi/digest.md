Tin buổi sáng của Linglot, {{date}}
Máy {{state}}; Zalo {{zalo}}.
Hôm qua đã gửi {{sentYesterday}} tin.
{{#if draftTotal}}Tin nháp hôm qua: {{draftTotal}}
{{#each draftLines}}- {{this}}
{{/each}}{{/if}}{{#if noDrafts}}Hôm qua không có tin nháp.
{{/if}}{{#if unconfirmed}}Có {{unconfirmed}} nhóm chưa có người xác nhận.
{{/if}}{{#if alertLines}}Cảnh báo từ lần trước:
{{#each alertLines}}- {{this}}
{{/each}}{{/if}}{{#if notebook}}{{notebook}}
{{/if}}{{#if joiners}}Thành viên mới trong phòng điều khiển (chưa được cấp quyền):
{{#each joiners}}- {{this}}
{{/each}}{{/if}}{{#if todayLines}}Hôm nay:
{{#each todayLines}}- {{this}}
{{/each}}{{/if}}{{#if planLines}}Kế hoạch chờ duyệt:
{{#each planLines}}- {{this}}
{{/each}}{{/if}}{{#if lateLines}}Hôm qua có việc làm muộn:
{{#each lateLines}}- {{this}}
{{/each}}{{/if}}{{#if skippedLines}}Việc bị bỏ qua khi máy tắt:
{{#each skippedLines}}- {{this}}
{{/each}}{{/if}}{{#if sheetLines}}Bảng tính:
{{#each sheetLines}}- {{this}}
{{/each}}{{/if}}{{#if unreachableLines}}Chưa nhắn riêng được:
{{#each unreachableLines}}- {{this}}
{{/each}}{{/if}}{{#if teacherGroupLines}}Lớp chưa có nhóm giáo viên được xác nhận ({{me}} đang nhắn riêng giáo viên chính):
{{#each teacherGroupLines}}- {{this}}
{{/each}}{{/if}}{{#if unansweredLines}}Tin phụ huynh chờ quá lâu hôm qua:
{{#each unansweredLines}}- {{this}}
{{/each}}{{/if}}{{#if lateWorkLines}}Bài nộp muộn hôm qua:
{{#each lateWorkLines}}- {{this}}
{{/each}}{{/if}}{{#if gradingLines}}Chấm bài (thứ 2, độ chính xác theo trình độ):
{{#each gradingLines}}- {{this}}
{{/each}}{{/if}}
