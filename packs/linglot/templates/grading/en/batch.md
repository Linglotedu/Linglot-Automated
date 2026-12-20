{{#if late}}Late workbook{{/if}}{{#if onTime}}Workbook{{/if}} of {{classId}}, week {{from}}–{{to}}: I graded {{count}} pieces of work, waiting for your approval.
{{#each lines}}{{this}}
{{/each}}{{#if hasWaiting}}{{waiting}}
{{/if}}{{#if hasNoFamily}}{{noFamily}}
{{/if}}{{#if hasUnsure}}A ? on a page marks an answer I could not read for sure (never counted wrong). Decide each one, or reply “ok hết” (all as I read them).
{{/if}}To correct, write for example “Minh câu 3 đúng, câu 5 sai; An 8,5” (item 3 right, item 5 wrong; An 8.5); replying to a student's page needs no name. If everything is right, reply “ok”. The graded pages follow in the next messages.