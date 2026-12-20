{{#if pages}}I need answer keys to grade homework:
{{#each pages}}- book {{book}}, page {{page}} (class {{cls}})
{{/each}}Please send a photo of the answer page of the teacher's book with “{{example}}” (or type the key). I read it back and store it after your “ok”.
{{/if}}{{#if books}}{{#each books}}Which book does class {{this}} use?
{{/each}}Please answer “class {{bookClass}} uses book …”.
{{/if}}
