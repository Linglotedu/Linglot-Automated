{{#if unsure}}I am not sure which command you mean:
{{/if}}{{#if unknown}}I did not understand this message. Did you mean:
{{/if}}{{#each items}}- {{label}}: {{example}}
{{/each}}
