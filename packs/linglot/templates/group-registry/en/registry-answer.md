{{#each items}}{{#if confirmed}}Noted {{code}}: the group "{{groupName}}" belongs to {{studentName}} ({{classId}}).
{{/if}}{{#if rejected}}Noted {{code}}: not that student. Reply {{code}} is <name> to pick the right one.
{{/if}}{{#if notFound}}{{code}}: I cannot find "{{name}}" in class {{classId}}. Please write the full name.
{{/if}}{{#if noProposal}}{{code}} has no student to confirm yet. Reply {{code}} is <name>.
{{/if}}{{#if notPrivate}}Noted {{code}}: the group "{{groupName}}" is not a student's private group.
{{/if}}{{#if kept}}Noted {{code}}: keeping the group "{{groupName}}" of {{studentName}}.
{{/if}}{{#if closedGroup}}Noted {{code}}: the group "{{groupName}}" is no longer linked to {{studentName}}; Linglot will send nothing to it.
{{/if}}{{#if movedClass}}Noted {{code}}: the group "{{groupName}}" moves to class {{name}}.
{{/if}}{{#if keptClass}}Noted {{code}}: the group "{{groupName}}" stays in class {{classId}}.
{{/if}}{{#if closed}}{{code}} has already been dealt with.
{{/if}}{{#if unknown}}I cannot find the code {{code}}.
{{/if}}{{#if unclear}}{{code}}: please answer in the form shown in the question.
{{/if}}{{#if classGroup}}Noted {{code}}: "{{groupName}}" is a {{#if classId}}group of {{classId}}{{/if}}{{#if noClass}}teachers' group of a 1-1 learner{{/if}}.
{{/if}}{{#if notClassGroup}}Noted {{code}}: "{{groupName}}" is not what I took it for; I will send nothing there.
{{/if}}{{/each}}
