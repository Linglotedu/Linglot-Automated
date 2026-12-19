{{#if trial}}(Chế độ thử) {{/if}}{{#if applied}}Đã ghi điểm danh họp chuyên môn {{date}}: {{/if}}{{#if ask}}Điểm danh họp chuyên môn {{date}}: {{/if}}{{#if trial}}Điểm danh họp chuyên môn {{date}}: {{/if}}{{#if none}}mọi người có mặt đúng giờ.{{/if}}
{{#each lines}}- {{this}}
{{/each}}{{#if ask}}Trả lời "ok" kèm mã dưới đây để ghi nhận (Linglot chỉ ghi sự việc, mức trừ do ban quản lý quyết định), hoặc "không" để hủy.{{/if}}{{#if trial}}Chưa ghi gì: tính năng họp đang ở chế độ thử.{{/if}}
