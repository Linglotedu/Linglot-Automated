---
kind: core
---
Sửa lỗi quyền trước khi Giai đoạn 2 lên bản chính. Quyền ghi theo vai trò (ví dụ "chuyên môn") nay chỉ khớp khi người đó có
vai trò cho mọi lớp, cho đúng lớp của việc, hoặc cho trình độ chứa lớp đó (chuyên môn B2 làm được cho B2.2, không làm được
cho B1.7). Trước đó, trên nhánh Giai đoạn 2, một vai trò gắn với một lớp khớp cho mọi lớp. "Hướng dẫn" / "em làm được gì?"
và các câu hỏi xem tất cả các lớp vẫn dùng được với mọi giáo viên, trợ giảng, chuyên môn và nhân viên, dù vai trò gắn với
lớp hay trình độ nào.
<!-- en -->
A permission fix before Phase 2 reaches the main line. A role permission (for example "head of level") now matches only when
the person holds the role for every class, for the action's own class, or for the level that contains it (a B2 head acts on
B2.2, not on B1.7). Before, on the Phase 2 branch, a role tied to one class matched every class. "Hướng dẫn" / "what can you
do?" and the reads of all classes still work for every teacher, assistant, head of level and staff member, whatever class or
level their role names.
