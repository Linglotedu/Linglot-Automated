Danh sách lớp {{classId}} trên bảng tính khác với danh sách Linglot đang có:
{{#each added}}+ Thêm: {{this}}
{{/each}}{{#each renamed}}~ Đổi tên: {{this}}
{{/each}}{{#each removed}}- Bỏ khỏi lớp: {{this}}
{{/each}}{{#if duplicates}}Lưu ý, bảng tính có tên trùng nhau:{{#each duplicates}} {{this}};{{/each}}
{{/if}}
