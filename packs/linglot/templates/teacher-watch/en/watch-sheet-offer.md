The sheet of class {{classId}} is missing parts of lesson {{n}} ({{date}}):
{{#each missing}}- {{this}}
{{/each}}{{#if ask}}Shall {{me}} fill them in from the report on Zalo? {{Me}} will write exactly the following, and no other column or block:
{{#each writes}}- {{this}}
{{/each}}{{/if}}{{#each notes}}- {{this}}
{{/each}}{{#if ask}}Reply "ok" and {{me}} will write it, or fill in the sheet yourself.{{/if}}{{#if manual}}Please fill in the sheet.{{/if}}
