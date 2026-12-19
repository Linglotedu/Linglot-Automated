The list of class {{classId}} in the spreadsheet differs from the one Linglot has:
{{#each added}}+ Add: {{this}}
{{/each}}{{#each renamed}}~ Rename: {{this}}
{{/each}}{{#each removed}}- Remove from the class: {{this}}
{{/each}}{{#if duplicates}}Note, the spreadsheet has names that appear twice:{{#each duplicates}} {{this}};{{/each}}
{{/if}}
