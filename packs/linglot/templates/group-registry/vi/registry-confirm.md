Có {{count}} chỗ {{me}} chưa chắc, {{you}} cho {{me}} biết với ạ:
{{#each items}}{{#if proposed}}- Nhóm “{{groupName}}” có phải của {{studentName}} lớp {{classId}} không ạ? ({{code}})
{{/if}}{{#if unmatched}}- Nhóm “{{groupName}}” là của bạn nào lớp {{classId}} ạ? ({{code}})
{{/if}}{{#if twin}}- Nhóm “{{groupName}}” trùng với nhóm “{{twin}}”: nhóm “{{groupName}}” có phải nhóm đang dùng không ạ? ({{code}})
{{/if}}{{#if leaver}}- {{studentName}} đã nghỉ lớp {{classId}}, nhóm “{{groupName}}” giữ hay đóng ạ? ({{code}})
{{/if}}{{#if moved}}- Nhóm “{{groupName}}” vừa đổi tên, trước là {{was}}: đổi thật không ạ? Trong lúc chờ {{me}} không nhắn gì vào đó. ({{code}})
{{/if}}{{#if staff}}- Nhóm “{{groupName}}” có đúng là nhóm giáo viên chung của trung tâm không ạ? Đúng thì {{me}} nhận ra thầy cô trong các nhóm lớp luôn. ({{code}})
{{/if}}{{#if learner}}- Nhóm “{{groupName}}” là nhóm giáo viên của một bạn học 1-1 phải không ạ? {{Me}} chưa thấy nhóm 1-1 nào cùng tên. ({{code}})
{{/if}}{{#if person}}- “{{who}}” trong nhóm “{{groupName}}” là phụ huynh, học sinh hay ai ạ? ({{code}})
{{/if}}{{/each}}{{#if strangers}}- {{Me}} chưa thấy ai của trung tâm trong mấy nhóm này, có đúng nhóm của mình không ạ: {{strangers}}?
{{/if}}{{#if more}}Còn {{more}} chỗ nữa, tuần sau {{me}} hỏi tiếp.
{{/if}}{{You}} nhắn một câu là được, ví dụ “nhóm … là của bạn … lớp …” hoặc “#G7 đúng”. Các nhóm khác {{me}} nhận ra hết rồi.
