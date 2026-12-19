Staff meeting {{time}} tonight ({{date}}): {{#if none}}No one asked for permission.{{/if}}{{#if items}}these people asked for permission:
{{#each items}}- {{name}} ({{kind}}){{#if text}}: {{text}}{{/if}}
{{/each}}{{/if}}
