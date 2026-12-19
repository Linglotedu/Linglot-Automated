{{#if trial}}(Trial mode) {{/if}}{{#if applied}}Applied: {{/if}}{{title}}
{{#each lines}}- {{this}}
{{/each}}{{#if ask}}Reply "ok" with the code below to apply it, or "no" to cancel.{{/if}}{{#if trial}}Nothing changed: the staff feature is in trial mode.{{/if}}
