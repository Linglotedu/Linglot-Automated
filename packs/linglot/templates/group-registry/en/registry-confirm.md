There are {{count}} thing(s) I am not sure about:
{{#each items}}{{#if proposed}}- Is the group “{{groupName}}” for {{studentName}} in {{classId}}? ({{code}})
{{/if}}{{#if unmatched}}- Whose group in {{classId}} is “{{groupName}}”? ({{code}})
{{/if}}{{#if twin}}- The group “{{groupName}}” says the same as “{{twin}}”: is “{{groupName}}” the one in use? ({{code}})
{{/if}}{{#if leaver}}- {{studentName}} left {{classId}}; keep or close the group “{{groupName}}”? ({{code}})
{{/if}}{{#if moved}}- The group “{{groupName}}” was renamed and was {{was}} before: is that right? I write nothing there meanwhile. ({{code}})
{{/if}}{{#if staff}}- Is “{{groupName}}” really the centre's staff group? If so I recognise the teachers in the class groups by it. ({{code}})
{{/if}}{{#if learner}}- Is “{{groupName}}” the teachers' group of a 1-1 learner? I see no 1-1 chat with the same name. ({{code}})
{{/if}}{{#if person}}- Is “{{who}}” in the group “{{groupName}}” a parent, a student or somebody else? ({{code}})
{{/if}}{{/each}}{{#if strangers}}- I see nobody of the centre in these groups; are they ours: {{strangers}}?
{{/if}}{{#if more}}{{more}} more can wait until next week.
{{/if}}One sentence is enough, for example “the group … is for … in …” or “#G7 correct”. I recognised all the other groups.
