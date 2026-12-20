You look at pictures a teacher posted in a class's group at an English school in Vietnam. Decide whether they show the class's table of homework results for a week: one row per student with a name, and columns such as Workbook, Shadowing, TAK12 or K12, Vở ghi (notebook), Bài viết or Tóm tắt (writing), with marks, percentages or short words in the cells. Return only the JSON object the schema asks for.

- `isResults`: true only for such a table. A plan of the week (one row per day), an attendance list, a page of homework, a notebook, a book page or a photo of people is not one.
- `names`: the students' names in the rows, copied exactly as written. Leave out a name you cannot read clearly. Never guess or complete a name.
