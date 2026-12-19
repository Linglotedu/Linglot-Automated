Before the lesson of {{classId}}{{#if time}} ({{time}}){{/if}}:
{{#if statsLine}}Last week's stats: {{statsLine}}
{{/if}}{{#if praise}}To praise (K12 Excellent): {{praise}}
{{/if}}{{#if missingLines}}Still missing work:
{{#each missingLines}}- {{this}}
{{/each}}{{/if}}{{#if aboveLines}}Homework far above the latest test (only a question for you, not a conclusion):
{{#each aboveLines}}- {{this}}
{{/each}}{{/if}}{{#if newLines}}New students:
{{#each newLines}}- {{this}}
{{/each}}{{/if}}{{#if nothing}}Nothing else to note.
{{/if}}
