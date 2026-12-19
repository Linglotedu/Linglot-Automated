Nobody has answered {{code}} yet ({{askedCount}} people were asked), so I am asking you.
{{what}} in {{where}}, at {{at}}:
{{#if text}}“{{text}}”
{{/if}}{{#if noText}}(The message text is not stored; please read it in the group.)
{{/if}}{{#if context}}Earlier messages:
{{#each context}}- {{this}}
{{/each}}{{/if}}Reply with a message that starts with {{code}}, for example “{{code}} Yes, the make-up lesson is on Friday at 20:00”. I will send your words unchanged to {{#if main}}the class group{{/if}}{{#if family}}the family's group{{/if}}.