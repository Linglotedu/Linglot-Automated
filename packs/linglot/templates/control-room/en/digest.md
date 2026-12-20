Linglot morning message, {{date}}
System {{state}}; Zalo {{zalo}}.
Sent yesterday: {{sentYesterday}} message(s).
{{#if draftTotal}}Drafts yesterday: {{draftTotal}}
{{#each draftLines}}- {{this}}
{{/each}}{{/if}}{{#if noDrafts}}No drafts yesterday.
{{/if}}{{#if unconfirmed}}{{unconfirmed}} group(s) still need someone to confirm them.
{{/if}}{{#if alertLines}}Alerts since last time:
{{#each alertLines}}- {{this}}
{{/each}}{{/if}}{{#if notebook}}{{notebook}}
{{/if}}{{#if joiners}}New members in the control room (no rights given yet):
{{#each joiners}}- {{this}}
{{/each}}{{/if}}{{#if todayLines}}Today:
{{#each todayLines}}- {{this}}
{{/each}}{{/if}}{{#if planLines}}Plans waiting for approval:
{{#each planLines}}- {{this}}
{{/each}}{{/if}}{{#if lateLines}}Yesterday, late steps:
{{#each lateLines}}- {{this}}
{{/each}}{{/if}}{{#if skippedLines}}Steps skipped while the machine was off:
{{#each skippedLines}}- {{this}}
{{/each}}{{/if}}{{#if sheetLines}}Spreadsheets:
{{#each sheetLines}}- {{this}}
{{/each}}{{/if}}{{#if unreachableLines}}Not reachable by direct message:
{{#each unreachableLines}}- {{this}}
{{/each}}{{/if}}{{#if teacherGroupLines}}Classes without a confirmed teacher group (I write to the main teacher alone):
{{#each teacherGroupLines}}- {{this}}
{{/each}}{{/if}}{{#if unansweredLines}}Parent messages that waited too long yesterday:
{{#each unansweredLines}}- {{this}}
{{/each}}{{/if}}{{#if lateWorkLines}}Late homework received yesterday:
{{#each lateWorkLines}}- {{this}}
{{/each}}{{/if}}{{#if gradingLines}}Grading (Monday, accuracy per level):
{{#each gradingLines}}- {{this}}
{{/each}}{{/if}}
