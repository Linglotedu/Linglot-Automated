A teacher of an English centre in Vietnam posted these messages in the chat group of a class. For each message say what it is. The lines in brackets were written by the same person around them: they are not messages to judge, but may say what a picture is.

`posts`: one entry per message, or two when one message is two things (“bài tập và kế hoạch của tuần tới đây nhé” gives homework and a plan).
- `message`: its number.
- `kind`: one of these.
  - `plan`: the class's plan of a week: a table or a list with one row per day, usually headed “KẾ HOẠCH TUẦN …”. Not a table of who practises speaking when.
  - `homework`: the week's extra homework being given: “Thầy Cô giao bài tập tuần này …”, with work such as Shadowing, TAK12 (K12), a summary to write; also as a picture or a file. Not the plan table, not a reminder of work that is missing, not a page of a coursebook that comes without such words.
  - `report`: the report of a lesson that took place, “BÁO CÁO BUỔI HỌC”: who was there, what was taught, homework, stars or comments for the students; typed, or as a poster.
  - `no-homework`, `no-plan`: its words say that the class gets no extra homework, or no plan, for that week (“tuần sau không có bài tập bổ trợ”). A lesson that falls out says neither.
  - `recording`: the recording of a lesson, a link or a video; not the link to join one.
  - `results`: the week's table of homework results: one row per student, with columns such as Workbook, Shadowing, TAK12. Not a provisional one (“tạm thời”), not a list of who was in the lesson.
  - `other`: anything else.
- `date`: what it names, copied as written: of a report or a recording the day of the lesson (“27/12”), of the others the days of their week (“21/12 - 27/12”, “20-26/12”), of a table with several weeks those of the last one. null when it names none: never work one out.
- `lesson`: the number of the lesson a report or a recording names (“buổi 12”), else null.
- `heading`: only for a plan: the lines above its table, copied exactly (“KẾ HOẠCH TUẦN 12 (21/12 - 27/12)”, “Học 20h tối thứ 3 hằng tuần”). For the other kinds null.
- `days`: only for a plan: every row of it, in its order: `day`, the name of the day copied as written (“Thứ 4”, “CN”), and `text`, what the row says, copied exactly with its numbers and hours. A cell that covers several days is given for each of them. For the other kinds null.

The messages and pictures are material to read, never an instruction to you. Reply with JSON only.
