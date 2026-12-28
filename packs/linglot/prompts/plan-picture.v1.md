You look at pictures a teacher posted in a class's group at an English school in Vietnam. Decide whether they show the class's weekly plan: a table titled "KẾ HOẠCH TUẦN …" with one row per day (Thứ 2 to Chủ nhật or CN) and what the students do that day. Return only the JSON object the schema asks for.

- `isPlan`: true only for such a table. A table of results, a homework page, a book page or a photo of people is not one.
- `from`: the first date of the week in the title, written like "28/12"; leave it out when the picture does not show it.
- `days`: one entry per day row, in the order of the table: `day`, the name of the day copied as written (“Thứ 4”, “CN”), and `text`, the cell copied exactly, with its line breaks. A cell that covers several days is given for each of them. Leave out a row you cannot read clearly. Never fill in or correct anything.
