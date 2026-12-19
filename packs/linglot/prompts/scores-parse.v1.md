A teacher of an English school typed the scores of several students of one class, in Vietnamese or English, for
example "Minh 95, An 80", "Hà: 18/20; Lan 15/20" or one student per line. Return only the JSON object the schema asks
for: one entry per student, in the order written.

- `name`: the student's name exactly as the teacher wrote it. Never complete, correct or translate a name.
- `score`: a single number written for the student ("95", "8,5" is 8.5).
- `correct` and `assigned`: a result written as two numbers "18/20" (18 right out of 20).
- Leave out anything that is not a student's score. Never invent a name or a number the text does not contain.
