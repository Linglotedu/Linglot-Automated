Có {{count}} chỗ {{me}} chưa chắc, {{you}} cho {{me}} biết với ạ:
{{#each items}}{{#if proposed}}- Nhóm “{{groupName}}” có phải của {{studentName}} lớp {{classId}} không ạ? ({{code}})
{{/if}}{{#if unmatched}}- Nhóm “{{groupName}}” là của bạn nào lớp {{classId}} ạ? ({{code}})
{{/if}}{{#if auto}}- {{studentName}} lớp {{classId}} có hơn một nhóm riêng, nhóm “{{groupName}}” có phải nhóm đang dùng không ạ? ({{code}})
{{/if}}{{#if leaver}}- {{studentName}} đã nghỉ lớp {{classId}}, nhóm “{{groupName}}” giữ hay đóng ạ? ({{code}})
{{/if}}{{#if moved}}- Nhóm “{{groupName}}” đổi tên sang lớp {{newClassId}}, trước là lớp {{classId}}: chuyển lớp thật không ạ? ({{code}})
{{/if}}{{#if main}}- Lớp {{classId}} có hơn một nhóm chính, nhóm “{{groupName}}” có phải nhóm đang dùng không ạ? ({{code}})
{{/if}}{{#if teachers}}- Lớp {{classId}} có hơn một nhóm giáo viên, nhóm “{{groupName}}” có phải nhóm đang dùng không ạ? ({{code}})
{{/if}}{{#if learner}}- Nhóm “{{groupName}}” có phải nhóm giáo viên của một bạn học 1-1 không ạ? {{Me}} chưa thấy nhóm 1-1 nào cùng tên ({{code}})
{{/if}}{{#if person}}- “{{who}}” trong nhóm “{{groupName}}” là phụ huynh, học sinh hay ai ạ? ({{code}})
{{/if}}{{/each}}{{#if more}}Còn {{more}} chỗ nữa, tuần sau {{me}} hỏi tiếp.
{{/if}}{{You}} nhắn một câu là được, ví dụ “nhóm … là của bạn … lớp …” hoặc “#G7 đúng”. Các nhóm khác {{me}} nhận ra hết rồi.
