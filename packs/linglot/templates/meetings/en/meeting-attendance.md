{{#if trial}}(Trial mode) {{/if}}{{#if applied}}Attendance of the staff meeting {{date}} recorded: {{/if}}{{#if ask}}Attendance of the staff meeting {{date}}: {{/if}}{{#if trial}}Attendance of the staff meeting {{date}}: {{/if}}{{#if none}}everyone came on time.{{/if}}
{{#each lines}}- {{this}}
{{/each}}{{#if ask}}Reply "ok" with the code below to record it (Linglot records the facts only; the management decides any deduction), or "no" to cancel.{{/if}}{{#if trial}}Nothing was recorded: the meetings feature is in trial mode.{{/if}}
