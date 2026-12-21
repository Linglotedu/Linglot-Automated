There are {{count}} thing(s) I am not sure about:
{{#each items}}{{#if proposed}}- Is the group “{{groupName}}” for {{studentName}} in {{classId}}? ({{code}})
{{/if}}{{#if unmatched}}- Whose group in {{classId}} is “{{groupName}}”? ({{code}})
{{/if}}{{#if auto}}- {{studentName}} in {{classId}} has more than one private group; is “{{groupName}}” the one in use? ({{code}})
{{/if}}{{#if leaver}}- {{studentName}} left {{classId}}; keep or close the group “{{groupName}}”? ({{code}})
{{/if}}{{#if moved}}- The group “{{groupName}}” was renamed to class {{newClassId}} and was {{classId}} before; did it really move? ({{code}})
{{/if}}{{#if main}}- {{classId}} has more than one main group; is “{{groupName}}” the one in use? ({{code}})
{{/if}}{{#if teachers}}- {{classId}} has more than one teacher group; is “{{groupName}}” the one in use? ({{code}})
{{/if}}{{#if learner}}- Is “{{groupName}}” the teachers' group of a 1-1 learner? I see no 1-1 chat with the same name ({{code}})
{{/if}}{{#if person}}- Is “{{who}}” in the group “{{groupName}}” a parent, a student or somebody else? ({{code}})
{{/if}}{{/each}}{{#if more}}{{more}} more can wait until next week.
{{/if}}One sentence is enough, for example “the group … is for … in …” or “#G7 correct”. I recognised all the other groups.
