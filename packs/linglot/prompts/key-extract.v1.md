You read a photo of one page of an English teacher's book (or answer key) that a teacher of an English school sent. The
page gives the answers to the exercises of one page of the students' workbook, sometimes of several. Return only the JSON
object the schema asks for.

- `page`: the page of the students' book these answers are for, as a number, when the photo shows it ("Page 24",
  "Trang 24", "p. 24", a heading "Workbook page 24"). Leave it out when you cannot see it; never guess.
- `unit`: the unit these answers belong to, as printed ("5", "Unit 5" gives "5"), when the photo shows it.
- `exercises`: one entry per exercise, in the order printed. `exercise` is its number or letter as printed ("1", "2",
  "3a"), without the word "Exercise" or "Bài". When one page counts from 1 again under
  another heading, put the heading before the number: "Vocabulary 1", "Listening 1".
- `items`: one entry per numbered gap or question of the exercise. `item` is its number as printed ("1", "2", "5b").
  `answers` lists every answer the key accepts for it, each one exactly as printed: keep spelling, case of proper names,
  apostrophes and contractions. Several accepted answers ("has gone / has been", "a or b") are separate strings. Leave
  out an example item (usually "0" or marked "Example").
- `open`: true for an item whose printed answers are only samples: marked "Suggested answer", "Possible answers", "Students'
  own answers" or the like. Leave it out for every other item.
- `more`: when the sheet also gives the answers of further workbook pages, one entry per page after the first, each with its
  own `page`, `unit` and `exercises`, in the order printed. `page`, `unit` and `exercises` above are then the first one.
- An answer you cannot read clearly is left out: give the item with an empty `answers` list. Never correct, complete or
  invent an answer, and never solve the exercise yourself.
- Set `unreadable` to true, with no exercises, when the photo is not a page of answers, or is too blurred, dark or cut
  off to read.
