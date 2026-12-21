Linglot cần xác nhận {{count}} nhóm:
{{#each items}}{{#if proposed}}{{code}} nhóm "{{groupName}}" → {{studentName}} ({{classId}})? Trả lời {{code}} đúng / {{code}} sai / {{code}} là <tên>
{{/if}}{{#if unmatched}}{{code}} nhóm "{{groupName}}" chưa khớp bạn nào trong lớp {{classId}}. Trả lời {{code}} là <tên>
{{/if}}{{#if auto}}{{code}} nhóm "{{groupName}}" Linglot đã tự xếp cho {{studentName}} ({{classId}}). Đúng không? Trả lời {{code}} đúng / {{code}} sai / {{code}} là <tên>
{{/if}}{{#if leaver}}{{code}} bạn {{studentName}} rời lớp {{classId}} — nhóm riêng "{{groupName}}" giữ hay đóng? Trả lời {{code}} giữ / {{code}} đóng
{{/if}}{{#if moved}}{{code}} nhóm "{{groupName}}" đổi tên sang lớp {{newClassId}} — bạn {{studentName}} chuyển lớp? Trả lời {{code}} đúng / {{code}} sai
{{/if}}{{#if main}}{{code}} nhóm "{{groupName}}" là nhóm chính lớp {{classId}} phải không ạ? Trả lời {{code}} đúng / {{code}} sai, hoặc nhắn "thêm nhóm lớp {{classId}}" cho mọi nhóm của lớp
{{/if}}{{#if teachers}}{{code}} nhóm "{{groupName}}" là nhóm giáo viên lớp {{classId}} phải không ạ? Trả lời {{code}} đúng / {{code}} sai
{{/if}}{{/each}}
