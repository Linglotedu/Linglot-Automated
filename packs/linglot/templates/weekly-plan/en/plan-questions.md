{{#if one}}{{who}}, about the file of class {{classId}}: {{one}}{{/if}}{{#if many}}{{who}}, a few things in the file of class {{classId}}; please have a look:
{{#each list}}- {{text}}
{{/each}}{{/if}}
