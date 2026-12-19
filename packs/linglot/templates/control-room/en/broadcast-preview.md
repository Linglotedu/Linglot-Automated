Preview of the message to {{count}} group(s):
{{#each targets}}- {{this}}
{{/each}}
Message:
{{text}}
{{#if late}}
Note: it may not finish before {{quietStart}}; the rest will wait until the next morning.{{/if}}{{#if trial}}
Trial phase: messages go to the test group only, so even if approved this message will not be sent.{{/if}}
Reply "ok" with the code below to send it, or "no" to cancel.
