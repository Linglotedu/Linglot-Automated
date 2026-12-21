{{#if count}}Chỗ {{me}} chưa chắc ({{count}}):
{{#each items}}{{#if proposed}}{{code}} "{{groupName}}" → {{studentName}} ({{classId}})?
{{/if}}{{#if unmatched}}{{code}} "{{groupName}}" chưa khớp bạn nào trong lớp {{classId}}
{{/if}}{{#if twin}}{{code}} "{{groupName}}" trùng với nhóm "{{twin}}"
{{/if}}{{#if leaver}}{{code}} bạn {{studentName}} rời lớp {{classId}}, nhóm "{{groupName}}" giữ hay đóng?
{{/if}}{{#if moved}}{{code}} nhóm "{{groupName}}" vừa đổi tên, trước là {{was}}
{{/if}}{{#if staff}}{{code}} "{{groupName}}" có đúng nhóm giáo viên chung của trung tâm?
{{/if}}{{#if stranger}}{{code}} "{{groupName}}": {{me}} chưa thấy ai của trung tâm trong nhóm
{{/if}}{{#if learner}}{{code}} "{{groupName}}" là nhóm giáo viên của bạn học 1-1 nào?
{{/if}}{{#if person}}{{code}} “{{who}}” trong nhóm "{{groupName}}" là ai?
{{/if}}{{/each}}Trả lời "#G<số> đúng", "#G<số> sai", "#G<số> là <tên>", "#G<số> không phải nhóm riêng", hoặc "#G<số> giữ" / "#G<số> đóng".
{{/if}}{{#if unknownCount}}Nhóm chưa nhận ra là nhóm gì:
{{#each unknown}}- {{this}}
{{/each}}{{#if unknownMore}}...và còn nữa.
{{/if}}{{/if}}{{#if rosterStatus}}Danh sách lớp: {{rosterStatus}}
{{/if}}
