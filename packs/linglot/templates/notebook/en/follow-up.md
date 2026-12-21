{{#if one}}{{call}}, could you look at this one: {{line}}{{/if}}{{#if many}}{{call}}, could you look at these:
{{#each lines}}- {{this}}
{{/each}}{{/if}}
