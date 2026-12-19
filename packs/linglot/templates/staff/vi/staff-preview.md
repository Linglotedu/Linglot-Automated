{{#if trial}}(Chế độ thử) {{/if}}{{#if applied}}Đã áp dụng: {{/if}}{{title}}
{{#each lines}}- {{this}}
{{/each}}{{#if ask}}Trả lời "ok" kèm mã dưới đây để áp dụng, hoặc "không" để hủy.{{/if}}{{#if trial}}Chưa thay đổi gì: tính năng nhân viên đang ở chế độ thử.{{/if}}
