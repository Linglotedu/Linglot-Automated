{{#if count}}What I am not sure about ({{count}}):
{{#each items}}{{#if proposed}}{{code}} "{{groupName}}" → {{studentName}} ({{classId}})?
{{/if}}{{#if unmatched}}{{code}} "{{groupName}}" matches no student in class {{classId}}
{{/if}}{{#if auto}}{{code}} "{{groupName}}" is it the group in use of {{studentName}} ({{classId}})? There is more than one
{{/if}}{{#if leaver}}{{code}} {{studentName}} left class {{classId}} — keep or close the group "{{groupName}}"?
{{/if}}{{#if moved}}{{code}} group "{{groupName}}" was renamed to class {{newClassId}} — has {{studentName}} moved class?
{{/if}}{{#if main}}{{code}} "{{groupName}}" is the main group of {{classId}}?
{{/if}}{{#if teachers}}{{code}} "{{groupName}}" is the teacher group of {{classId}}?
{{/if}}{{#if learner}}{{code}} "{{groupName}}" is the teachers' group of which 1-1 learner?
{{/if}}{{#if person}}{{code}} who is “{{who}}” in the group "{{groupName}}"?
{{/if}}{{/each}}Reply "#G<number> correct", "#G<number> wrong", "#G<number> is <name>", "#G<number> not a private group", or "#G<number> keep" / "#G<number> close".
{{/if}}{{#if unknownCount}}Groups not recognised yet:
{{#each unknown}}- {{this}}
{{/each}}{{#if unknownMore}}...and more.
{{/if}}{{/if}}{{#if rosterStatus}}Class lists: {{rosterStatus}}
{{/if}}
