Linglot needs {{count}} group(s) confirmed:
{{#each items}}{{#if proposed}}{{code}} group "{{groupName}}" → {{studentName}} ({{classId}})? Reply {{code}} correct / {{code}} wrong / {{code}} is <name>
{{/if}}{{#if unmatched}}{{code}} group "{{groupName}}" matches no student in class {{classId}}. Reply {{code}} is <name>
{{/if}}{{#if auto}}{{code}} group "{{groupName}}" was matched by Linglot to {{studentName}} ({{classId}}). Is that right? Reply {{code}} correct / {{code}} wrong / {{code}} is <name>
{{/if}}{{#if leaver}}{{code}} {{studentName}} left class {{classId}} — keep or close the private group "{{groupName}}"? Reply {{code}} keep / {{code}} close
{{/if}}{{#if moved}}{{code}} group "{{groupName}}" was renamed to class {{newClassId}} — has {{studentName}} moved class? Reply {{code}} correct / {{code}} wrong
{{/if}}{{#if main}}{{code}} is "{{groupName}}" the main group of {{classId}}? Reply {{code}} correct / {{code}} wrong, or type "add the groups of {{classId}}" for all of the class's groups
{{/if}}{{#if teachers}}{{code}} is "{{groupName}}" the teacher group of {{classId}}? Reply {{code}} correct / {{code}} wrong
{{/if}}{{/each}}
