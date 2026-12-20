You read one cell of a class's weekly plan at an English school in Vietnam: what the students do on one day, in Vietnamese with English words. Fixed rules read most of it; the message names the words they could not read. Return only the JSON object the schema asks for.

List in `items` each piece of homework that those words say the students hand in that day ("nộp", "nạp", "gửi") or do that day. For each:

- `words`: the words that name the work, copied exactly from the cell, without "nộp" or "nạp".
- `kind`: `workbook` (Workbook, WB), `k12` (TAK12, K12 site), `shadowing`, `summary` (a piece of writing: tóm tắt, bài viết, essay, letter, email, review), `notebook` (vở ghi), `workbook_fix` (the book with the corrected Workbook), `writing_fix` (the book with the corrected writing), `supplementary` (bài bổ trợ), or `other` when none fits.

Leave out what students only receive ("nhận"), what the teacher does (GV chấm, thống kê, giao bài), the lesson itself, and general words ("bổ sung bài còn thiếu"). Never add work the cell does not name. With nothing to list, return an empty list.
