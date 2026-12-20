Cô Hà, {{#if one}}the next fees are due for {{#each items}}{{this}}{{/each}}.{{/if}}{{#if many}}the next fees are due for these classes:
{{#each items}}- {{this}}
{{/each}}{{/if}}
Once they are in, write “the fees of {{classId}} are in” and I will stop reminding.