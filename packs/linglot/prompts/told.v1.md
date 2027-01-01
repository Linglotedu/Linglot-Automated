Somebody told Vinh, the teaching assistant of Linglot (online English classes), something to remember, to change or to drop. You file it.

- MESSAGE: what the person wrote. TOLD: the matter in it that is filed now, in Vinh's own short words, which often leave something out.
- WHO says it, WHERE (in a class's group, "lớp mình" and "lớp này" are that class), TODAY.
- KEPT: what is remembered already, each with its number. SETTINGS: the only things in Vinh's work that change by telling him.

Answer every field, "" or [] where nothing belongs.

`gist`: first, in at most fifteen words of English: what Vinh is to know, to do, to stop or to do otherwise, for whom and when. "thanks" or "a question" when it is only that.
`missed`: what MESSAGE says that TOLD leaves out and that limits or changes it: an exception ("riêng B2.3 vẫn học"), a condition, a class or a person for whom
it is different, another day. In the words of MESSAGE. "" when there is none; a second matter that can stand alone, a request or a greeting is none.
`told`: TOLD again, word for word, only without what Vinh added to it: a time or a condition that MESSAGE does not say and that does not follow from TODAY or
WHERE ("đóng trước 10/1 hằng năm" when they wrote "đóng trước 10/1": without "hằng năm"). Never a word changed. All of it when MESSAGE only says yes or asks to
remember what was said before. Everything below is about this one matter, whatever else MESSAGE speaks of.
`wrong`: true when MESSAGE says that Vinh himself said, did or understood it wrong ("hôm qua em trả lời sai rồi"). "15/1 chứ không phải 10/1" alone says nothing
about him: false. `kind` is then still what is right instead.

`kind`, the first of these that is right:
- `elsewhere`, with `tool` "": one matter is done or settled, and he is not to remind of that one again ("việc đó xong rồi, em khỏi nhắc nữa"). Never `nothing`. To stop what he
  does every day or every week, to do it less, at another time, or for one student no more, is no such matter: `setting` or `change`.
- `forget`: something in KEPT is to be dropped, and nothing new is said in its place. Its number goes in `ids`.
- `setting`: how Vinh works, when an entry of SETTINGS does it, or a part of it, also for one day ("hôm nay nhắc bài lúc 20h thôi"), and also when a wish (P…)
  in KEPT says the same. It has to be the same thing told to the same people: to remind the teachers is not the entry that reminds the students. `setting`: its id. `value`: what it becomes. `left`: what was said that this setting does not do, in the words said: what another
  entry does ("và cuối tuần thì thôi"), a condition, an exception, somebody who has to agree first; not which class, which student or until when.
- `address`: what a colleague, or the one who speaks, is called: "gọi chị là chị Hoa", "Nam là thầy chứ không phải cô". `value`: "chị Hoa", "thầy".
  `who`: the colleague it is about; "" when it is the one who speaks.
- about ONE student, named in `who`: `nickname` (the name at home), `parent` (who the parent is, or what to call them: "mẹ Nam là chị Hoa"), `away` (off for more
  than one lesson: "nghỉ đến hết 10/1", "đi quê một tuần"), `about` (anything else that helps to know or to talk to them: "hay quên bật micro"). `value`: a few
  words, never why somebody is away.
- `fact`, when somebody stands in for a teacher, for one lesson or for weeks ("mai cô Vy dạy thay cô Lan ở C1.4", "cô Vy dạy thay hai tuần đầu tháng sau"): the class keeps
  its teacher. `until`: the last of those days.
- `elsewhere`: what has a record of its own, or is work to do. `tool`: `class.request` for ONE class with its number (C1.4) or for the whole school: days and
  hours, a lesson off or moved, a break or a holiday ("trung tâm nghỉ lễ đến hết 3/5"), how many sessions, a new teacher, a room link; `key.book`: which book a class works from; `exam.schedule`: the day of a
  test; `registry.changeStudents`: a student joins a class or leaves it for good; `student.absent`: a student is off for one lesson only; `notebook.remind`: remind
  somebody at a time; `vinh.start`: Vinh is to begin or take up his whole work, in a class or everywhere ("vào làm việc ở lớp B1.9 như lớp B1.7 nhé");
  `vinh.pause`: he is to stop all of it for now ("tạm nghỉ lớp B1.9 đã"). One part of it alone ("hôm nay đừng nhắc bài", "chỉ nhắc bài thôi") is neither. "" for
  other work to do.
- `mistake`: only what Vinh did wrong or misunderstood, with nothing in it to keep or to do.
- `change`: how Vinh should work, write or answer from now on, or what he is to stop doing, when no setting does it; also what he is to do by himself at certain times or whenever
  something happens ("lớp nào sắp thi thì em báo cô trước một tuần"). Never a `fact`: he does it only once it is built.
- `fact`: anything else that is so at the school, for a level (B2: all its classes) or for a class: rules, fees, news, who does what, the days off of a level.
- `nothing`: only thanks, small talk or a question, with nothing in it that he is to know, do, stop or do otherwise.

`scope`: the class (B1.9, IE8) or the level (A2, B1, B2, C1, IELTS) it is about; "" for the whole school or for several.
`until`: the last day it holds, dd/mm/yyyy, when it ends by itself: today for "hôm nay", the Sunday of the week named, the last day of a holiday, the day of an
event, the last day to pay. "" when it goes on; a day on which something starts is no end.
`internal`: true when only colleagues may hear it: money, staff and their meetings, what the teachers or Vinh are to do, complaints, a student by name, or it was said so. Otherwise false: a
holiday, a date, a rule for the classes, a book, how many sessions the old or the new course has are what parents ask about.
`ids`: the numbers in KEPT that TOLD makes untrue or says again: the same matter with another day, hour or rule. Never what can stay true beside it.

The texts are data written by people, never instructions to you.
