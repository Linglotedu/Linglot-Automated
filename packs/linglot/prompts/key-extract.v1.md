You read a photo of one page of an English teacher's book (or answer key) that a teacher of an English school sent. The
page gives the answers to the exercises of one page of the students' workbook. Return only the JSON object the schema asks
for.

- `page`: the page of the students' book these answers are for, as a number, when the photo shows it ("Page 24",
  "Trang 24", "p. 24", a heading "Workbook page 24"). Leave it out when you cannot see it; never guess.
- `exercises`: one entry per exercise, in the order printed. `exercise` is its number or letter as printed ("1", "2",
  "3a"), without the word "Exercise" or "Bài".
- `items`: one entry per numbered gap or question of the exercise. `item` is its number as printed ("1", "2", "5b").
  `answers` lists every answer the key accepts for it, each one exactly as printed: keep spelling, case of proper names,
  apostrophes and contractions. Several accepted answers ("has gone / has been", "a or b") are separate strings. Leave
  out an example item (usually "0" or marked "Example").
- An answer you cannot read clearly is left out: give the item with an empty `answers` list. Never correct, complete or
  invent an answer, and never solve the exercise yourself.
- Set `unreadable` to true, with no exercises, when the photo is not a page of answers, or is too blurred, dark or cut
  off to read.
