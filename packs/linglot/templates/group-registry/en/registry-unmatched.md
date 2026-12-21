{{#if count}}What I am not sure about ({{count}}):
{{#each items}}{{#if proposed}}{{code}} "{{groupName}}" → {{studentName}} ({{classId}})?
{{/if}}{{#if unmatched}}{{code}} "{{groupName}}" matches no student in class {{classId}}
{{/if}}{{#if twin}}{{code}} "{{groupName}}" says the same as the group "{{twin}}"
{{/if}}{{#if leaver}}{{code}} {{studentName}} left class {{classId}}; keep or close the group "{{groupName}}"?
{{/if}}{{#if moved}}{{code}} group "{{groupName}}" was renamed; it was {{was}} before
{{/if}}{{#if staff}}{{code}} is "{{groupName}}" the centre's staff group?
{{/if}}{{#if stranger}}{{code}} "{{groupName}}": I see nobody of the centre in it
{{/if}}{{#if learner}}{{code}} "{{groupName}}" is the teachers' group of which 1-1 learner?
{{/if}}{{#if person}}{{code}} who is “{{who}}” in the group "{{groupName}}"?
{{/if}}{{/each}}Reply "#G<number> correct", "#G<number> wrong", "#G<number> is <name>", "#G<number> not a private group", or "#G<number> keep" / "#G<number> close".
{{/if}}{{#if unknownCount}}Groups not recognised yet:
{{#each unknown}}- {{this}}
{{/each}}{{#if unknownMore}}...and more.
{{/if}}{{/if}}{{#if rosterStatus}}Class lists: {{rosterStatus}}
{{/if}}
