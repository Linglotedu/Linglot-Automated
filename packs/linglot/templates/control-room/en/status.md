Linglot {{state}} (version {{version}}).
Zalo: {{zalo}}.
Queue: {{queued}} message(s) waiting, {{drafts}} draft(s).
Sent today: {{sentToday}} message(s).
{{#if trial}}{{trial}}.
{{/if}}{{#each waiting}}{{this}}
{{/each}}{{#if stopped}}{{stopped}}
{{/if}}{{#if hold}}Messages to parents and students are on hold: {{hold}}.
{{/if}}{{#if reason}}Needs attention: {{reason}}
{{/if}}
