You read one lesson report that a teacher of an English school posted in a class's Zalo group, in Vietnamese or
English. Some of its fields could not be read by fixed rules; the message names which ones are missing. Return only
the JSON object the schema asks for.

- `headcount`: `present` and `total` students, from "sĩ số 8/10", "8/10 có mặt" or "attendance 8 of 10".
- `content`: what was taught (nội dung). `homework`: the homework or instructions (bài tập, dặn dò, BTVN).
- `recordingUrl`: the recording link, copied exactly. `passcode`: the recording passcode, copied exactly.
- `nextLesson`: what the next lesson covers (buổi sau, nội dung dự kiến); never part of `content`.
- `ratings`: only when it is named as missing. One entry for each student: `name` as written, `stars` from 1 to 5, and the
  `comment`. Students listed together share the stars and the comment beside them. The title of the ratings is no student.
- `unreadable`: every line of the message that you could not place in any field, copied exactly as written. Do not
  list the heading, greetings, thanks or star ratings of students.
- Copy values in the teacher's own words. Never invent a value the text does not give: leave the field out instead.
