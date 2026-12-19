Ghi chú trước buổi học lớp {{classId}}{{#if time}} ({{time}}){{/if}}:
{{#if statsLine}}Thống kê tuần trước: {{statsLine}}
{{/if}}{{#if praise}}Cần khen (K12 Rất tốt): {{praise}}
{{/if}}{{#if missingLines}}Còn thiếu bài:
{{#each missingLines}}- {{this}}
{{/each}}{{/if}}{{#if aboveLines}}Bài về nhà cao hơn hẳn bài kiểm tra (chỉ để {{you}} hỏi thêm, không phải kết luận):
{{#each aboveLines}}- {{this}}
{{/each}}{{/if}}{{#if newLines}}Học viên mới:
{{#each newLines}}- {{this}}
{{/each}}{{/if}}{{#if nothing}}Không có gì cần lưu ý thêm.
{{/if}}
