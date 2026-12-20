{{#if pages}}{{Me}} cần đáp án để chấm bài:
{{#each pages}}- sách {{book}}, trang {{page}} (lớp {{cls}})
{{/each}}{{You}} chụp trang đáp án trong sách giáo viên gửi {{me}} kèm câu “{{example}}” (hoặc gõ đáp án) giúp {{me}} nhé. {{Me}} đọc lại để {{you}} trả lời “ok” rồi mới lưu.
{{/if}}{{#if books}}{{#each books}}Lớp {{this}} dùng sách nào ạ?
{{/each}}{{You}} trả lời “lớp {{bookClass}} dùng sách …” giúp {{me}} nhé.
{{/if}}
