{{#if missed}}I'm not sure which task “{{missed}}” is, so here is what I can do.
{{/if}}{{#if items}}Here is what I can do for you:
{{#each items}}- {{label}}: “{{example}}”
{{/each}}{{#if more}}…and {{more}} more.
{{/if}}Ask “help {{sample}}” for the details of one. Plain words work too.{{/if}}{{#if none}}There is nothing I can do for you here yet.{{/if}}
