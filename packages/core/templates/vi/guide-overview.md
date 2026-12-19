{{#if missed}}{{Me}} chưa rõ “{{missed}}” là việc nào, {{me}} gửi {{you}} các việc {{me}} làm được nhé.
{{/if}}{{#if items}}{{Me}} giúp {{you}} được những việc này:
{{#each items}}- {{label}}: “{{example}}”
{{/each}}{{#if more}}…và {{more}} việc khác.
{{/if}}{{You}} hỏi “hướng dẫn {{sample}}” để {{me}} chỉ chi tiết nhé. Viết tự nhiên cũng được ạ.{{/if}}{{#if none}}Ở đây hiện chưa có việc nào {{me}} làm theo lời {{you}} được ạ.{{/if}}
