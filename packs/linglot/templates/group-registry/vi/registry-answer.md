{{#each items}}{{#if confirmed}}Đã ghi nhận {{code}}: nhóm "{{groupName}}" là của {{studentName}} ({{classId}}).
{{/if}}{{#if rejected}}Đã ghi nhận {{code}}: không phải bạn đó. Trả lời {{code}} là <tên> để chọn đúng bạn.
{{/if}}{{#if notFound}}{{code}}: {{me}} không tìm thấy "{{name}}" trong lớp {{classId}}. Bạn ghi đầy đủ họ tên giúp {{me}} nhé.
{{/if}}{{#if noProposal}}{{code}} chưa có bạn nào để xác nhận. Trả lời {{code}} là <tên>.
{{/if}}{{#if notPrivate}}Đã ghi nhận {{code}}: nhóm "{{groupName}}" không phải nhóm riêng của học sinh.
{{/if}}{{#if kept}}Đã ghi nhận {{code}}: giữ nhóm "{{groupName}}" của {{studentName}}.
{{/if}}{{#if closedGroup}}Đã ghi nhận {{code}}: nhóm "{{groupName}}" không còn gắn với {{studentName}}, Linglot sẽ không gửi gì vào nhóm này.
{{/if}}{{#if movedClass}}Đã ghi nhận {{code}}: nhóm "{{groupName}}" chuyển sang lớp {{name}}.
{{/if}}{{#if keptClass}}Đã ghi nhận {{code}}: nhóm "{{groupName}}" vẫn thuộc lớp {{classId}}.
{{/if}}{{#if closed}}{{code}} đã được xử lý rồi.
{{/if}}{{#if unknown}}{{Me}} không thấy mã {{code}}.
{{/if}}{{#if unclear}}{{code}}: bạn trả lời giúp {{me}} theo mẫu trong tin hỏi nhé.
{{/if}}{{#if classGroup}}Đã ghi nhận {{code}}: "{{groupName}}" là nhóm {{#if classId}}của lớp {{classId}}{{/if}}{{#if noClass}}giáo viên của bạn học 1-1{{/if}}.
{{/if}}{{#if notClassGroup}}Đã ghi nhận {{code}}: "{{groupName}}" không phải nhóm như {{me}} đoán, {{me}} sẽ không gửi gì vào đó.
{{/if}}{{/each}}
