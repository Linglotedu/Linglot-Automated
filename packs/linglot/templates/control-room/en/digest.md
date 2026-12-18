Linglot morning message, {{date}}
Bot: {{state}}; Zalo {{zalo}}.
Yesterday the bot sent {{sentYesterday}} message(s).
{{#if draftTotal}}Drafts yesterday: {{draftTotal}}
{{#each draftLines}}- {{this}}
{{/each}}{{/if}}{{#if noDrafts}}No drafts yesterday.
{{/if}}{{#if unconfirmed}}{{unconfirmed}} group(s) still need someone to confirm them.
{{/if}}{{#if alertLines}}Alerts since last time:
{{#each alertLines}}- {{this}}
{{/each}}{{/if}}{{#if joiners}}New members in the control room (no rights given yet):
{{#each joiners}}- {{this}}
{{/each}}{{/if}}
