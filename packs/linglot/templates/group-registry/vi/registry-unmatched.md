{{#if count}}Chỗ {{me}} chưa chắc ({{count}}):
{{#each items}}{{#if proposed}}{{code}} "{{groupName}}" → {{studentName}} ({{classId}})?
{{/if}}{{#if unmatched}}{{code}} "{{groupName}}" chưa khớp bạn nào trong lớp {{classId}}
{{/if}}{{#if auto}}{{code}} "{{groupName}}" có phải nhóm đang dùng của {{studentName}} ({{classId}})? Bạn này có hơn một nhóm
{{/if}}{{#if leaver}}{{code}} bạn {{studentName}} rời lớp {{classId}} — nhóm "{{groupName}}" giữ hay đóng?
{{/if}}{{#if moved}}{{code}} nhóm "{{groupName}}" đổi tên sang lớp {{newClassId}} — bạn {{studentName}} chuyển lớp?
{{/if}}{{#if main}}{{code}} "{{groupName}}" là nhóm chính lớp {{classId}}?
{{/if}}{{#if teachers}}{{code}} "{{groupName}}" là nhóm giáo viên lớp {{classId}}?
{{/if}}{{#if learner}}{{code}} "{{groupName}}" là nhóm giáo viên của bạn học 1-1 nào?
{{/if}}{{#if person}}{{code}} “{{who}}” trong nhóm "{{groupName}}" là ai?
{{/if}}{{/each}}Trả lời "#G<số> đúng", "#G<số> sai", "#G<số> là <tên>", "#G<số> không phải nhóm riêng", hoặc "#G<số> giữ" / "#G<số> đóng".
{{/if}}{{#if unknownCount}}Nhóm chưa nhận ra là nhóm gì:
{{#each unknown}}- {{this}}
{{/each}}{{#if unknownMore}}...và còn nữa.
{{/if}}{{/if}}{{#if rosterStatus}}Danh sách lớp: {{rosterStatus}}
{{/if}}
