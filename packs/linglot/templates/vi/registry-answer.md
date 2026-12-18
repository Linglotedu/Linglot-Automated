{{#each items}}{{#if confirmed}}Đã ghi nhận {{code}}: nhóm "{{groupName}}" là của {{studentName}} ({{classId}}).
{{/if}}{{#if rejected}}Đã ghi nhận {{code}}: không phải bạn đó. Trả lời {{code}} là <tên> để chọn đúng bạn.
{{/if}}{{#if notFound}}{{code}}: mình không tìm thấy "{{name}}" trong lớp {{classId}}. Bạn ghi đầy đủ họ tên giúp mình nhé.
{{/if}}{{#if noProposal}}{{code}} chưa có bạn nào để xác nhận. Trả lời {{code}} là <tên>.
{{/if}}{{#if closed}}{{code}} đã được xử lý rồi.
{{/if}}{{#if unknown}}Mình không thấy mã {{code}}.
{{/if}}{{#if unclear}}{{code}}: bạn trả lời "{{code}} đúng", "{{code}} sai" hoặc "{{code}} là <tên>" giúp mình nhé.
{{/if}}{{/each}}
