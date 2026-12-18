{{#if count}}Nhóm đang chờ xác nhận ({{count}}):
{{#each items}}{{#if proposed}}{{code}} "{{groupName}}" → {{studentName}} ({{classId}})?
{{/if}}{{#if unmatched}}{{code}} "{{groupName}}" chưa khớp bạn nào trong lớp {{classId}}
{{/if}}{{/each}}Trả lời "#G<số> đúng", "#G<số> sai" hoặc "#G<số> là <tên>".
{{/if}}{{#if unknownCount}}Nhóm chưa nhận ra là nhóm gì:
{{#each unknown}}- {{this}}
{{/each}}{{#if unknownMore}}...và còn nữa.
{{/if}}{{/if}}{{#if rosterStatus}}Danh sách lớp: {{rosterStatus}}
{{/if}}
