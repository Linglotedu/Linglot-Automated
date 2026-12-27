Máy {{state}} (phiên bản {{version}}).
Zalo: {{zalo}}.
Hàng đợi: {{queued}} tin chờ gửi, {{drafts}} tin nháp (soạn thử, không gửi đi).
Hôm nay đã gửi {{sentToday}} tin.
{{#if trial}}{{trial}}.
{{/if}}{{#each waiting}}{{this}}
{{/each}}{{#if stopped}}{{stopped}}
{{/if}}{{#if hold}}Đang tạm giữ tin gửi phụ huynh và học sinh: {{hold}}.
{{/if}}{{#if reason}}Cần chú ý: {{reason}}
{{/if}}
