In {{where}}, at {{at}}:
{{#if text}}“{{text}}”
{{/if}}{{#if noText}}{{what}} (The message text is not stored; please read it in the group.)
{{/if}}{{#if context}}Earlier:
{{#each context}}- {{this}}
{{/each}}{{/if}}Please reply to this message and I will pass your words on unchanged to {{#if main}}the class group{{/if}}{{#if family}}the family's group{{/if}}.