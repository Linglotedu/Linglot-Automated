{{Me}} báo mấy bạn cần để ý ạ.{{#each weeks}}
Tuần {{week}} không nộp bài nào:{{#each classes}}
- {{classId}}: {{names}}{{/each}}{{/each}}{{#if again}}
Hai tuần liền không nộp, mọi người xem có cần gọi cho gia đình không ạ:{{#each again}}
- {{classId}}: {{names}}{{/each}}{{/if}}{{#if besides}}
Việc khác:{{/if}}{{#each others}}
- {{classId}}, {{name}}: {{what}}{{/each}}