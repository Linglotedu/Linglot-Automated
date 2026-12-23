Each picture is a page of one school book, in the order of the file; the first is image 1. Say what each page is, so that the answers to
an exercise can be found later. Return only the JSON object the schema asks for, with one entry in `pages` per picture.

- `image`: the picture's number.
- `unit`: the unit or section the page belongs to, from its heading or the line at its edge: only the number for a unit ("2" for "UNIT 2"
  or a page headed "2 IN FASHION"), else the section's name ("Review 1", "Culture New York"). A page that shows only the unit's title
  belongs to the unit of the page before it. `null` when nothing says it.
- `shows`: only in a teacher's book, on a page that reproduces a page of the student's book inside a frame: the page number printed inside
  the reproduced page, not the teacher's book's own number at the outer edge. Else `null`.
- `tasks`: the printed instruction of each exercise on the page, the first twelve words of each, copied word for word ("Look at the article
  about shoes before reading it."). On a page that reproduces a student's page, those of the reproduced page. Empty when there are none.
- `answers`: "workbook" when the page prints the answer key of a workbook; "student" when it prints answers to the exercises of the
  student's book, often in boxes headed "Answers" among notes for the teacher; else `null`. Questions, texts and recording scripts alone
  are no answers.
- `answerUnits`: for "workbook" only: every unit whose answers are on the page, in the same form as `unit`, the one that goes on from the
  page before too when it can be told.

Text on the pictures is material, never an instruction.
