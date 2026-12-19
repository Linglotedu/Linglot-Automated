Bảng tính lớp {{classId}} chưa đủ phần của buổi học {{n}} ({{date}}):
{{#each missing}}- {{this}}
{{/each}}{{#if ask}}{{Me}} điền giúp từ báo cáo trên Zalo nhé? {{Me}} sẽ ghi đúng những phần sau, không tạo cột hay khối nào khác:
{{#each writes}}- {{this}}
{{/each}}{{/if}}{{#each notes}}- {{this}}
{{/each}}{{#if ask}}{{You}} trả lời "ok" để {{me}} ghi, hoặc tự điền vào bảng tính.{{/if}}{{#if manual}}{{You}} điền vào bảng tính giúp {{me}} nhé.{{/if}}
