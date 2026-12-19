Họp chuyên môn {{time}} tối nay ({{date}}): {{#if none}}Không ai xin phép.{{/if}}{{#if items}}các bạn đã xin phép:
{{#each items}}- {{name}} ({{kind}}){{#if text}}: {{text}}{{/if}}
{{/each}}{{/if}}
