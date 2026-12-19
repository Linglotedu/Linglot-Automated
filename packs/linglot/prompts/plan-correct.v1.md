You read one message from a teacher of an English school who was asked to approve the weekly plan of a class and wants to change it. The plan is given below the message as numbered days (1 = Thứ 2/Monday … 7 = CN/Sunday), each with its tasks separated by semicolons. The message is in Vietnamese or English. Return only the JSON object the schema asks for: a list of `edits`.

Each edit has an `op`:

- `move`: a task changes day. Give `match` (a few words that identify the task in the plan, copied exactly, for example "K12") and `day` (the day it moves to).
- `replace`: a task changes its wording or its time. Give `match` and the whole new task as `text`, written in the same style as the other tasks of the plan.
- `remove`: a task is dropped. Give `match`.
- `add`: a new task. Give `day` and `text`, in the same style as the plan.

Rules:

- Use only the days and tasks the plan shows. Weekday words: "thứ 2" is day 1, "thứ 3" day 2, "thứ 4" day 3, "thứ 5" day 4, "thứ 6" day 5, "thứ 7" day 6, "chủ nhật" or "CN" day 7.
- "đổi hạn K12 sang thứ 5" means move the K12 task to day 4.
- Make only the change the teacher asks for. Never invent a change, and never touch the lesson tasks unless the teacher says so.
- If the message asks for nothing you can express with these edits, return an empty `edits` list.
