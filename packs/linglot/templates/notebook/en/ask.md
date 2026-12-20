{{#if one}}{{call}}, a quick question: {{line}}{{/if}}{{#if many}}{{call}}, a few questions:
{{#each lines}}- {{this}}
{{/each}}{{/if}}
