---
kind: feature
---
Tính năng mới "Lịch học các lớp" (bắt đầu ở chế độ thử). Ban quản lý gõ lệnh trong nhóm điều hành để nhập và đổi lịch
học của từng lớp: giờ học trong tuần ("B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau"), hủy một buổi ("B1.7 nghỉ thứ
5 tuần này"), đợt nghỉ ("lớp B2.2 nghỉ từ 24/12 đến 31/12"), ngày bắt đầu, GV, TA, link Zoom và bảng tính của lớp; GV
được đổi link Zoom của lớp mình. Mỗi thay đổi hiện bản xem trước có lịch cũ và lịch mới, và chỉ áp dụng khi ban quản lý
trả lời "ok" với mã #A. Câu không đúng mẫu nhưng gọi bot được AI đọc giúp rồi cũng hiện bản xem trước; AI không trả lời
thì bot gửi mẫu lệnh để gõ. "lịch lớp B2.2" cho xem lịch và các buổi sắp tới. Mỗi đêm lúc 00:05 bot lập sẵn các buổi học
14 ngày tới (đếm buổi trong đợt 26 buổi, không tính buổi hủy). Ở chế độ thử bot chỉ trả lời bản xem trước có ghi "(Chế
độ thử)" và không đổi gì. Liên kết bảng tính của các lớp trong cài đặt cũ được chép một lần vào bảng các lớp; cài đặt
cũ vẫn giữ nguyên. Sửa thêm: nhóm điều hành hoặc nhóm thử nghiệm đã chọn mà vắng khỏi danh sách nhóm của Zalo một lần
thì không còn bị tắt; phải vắng hai lần đồng bộ liền nhau (hoặc bot bị mời ra khỏi nhóm) mới tắt.
<!-- en -->
New feature "Class timetables" (starts in trial mode). The management types commands in the control group to enter
and change each class's timetable: weekly lesson times ("B1.7 moves to Tue, Thu at 19:30 from next week"), one
cancelled lesson ("B1.7 no class this Thursday"), breaks ("B2.2 break from 24/12 to 31/12"), the start date, the
teacher, the TA, the Zoom link and the class spreadsheet; a teacher may change their own class's Zoom link. Every change
shows a preview with the old and new timetable and is applied only when the management answers "ok" with its #A code.
A request that follows no pattern but is addressed to the bot is read by the AI and shown as the same preview; when the
AI does not answer, the bot replies with the commands to type. "timetable B2.2" shows the timetable and the coming
sessions. Every night at 00:05 the bot lays out the sessions of the next 14 days (numbered within the 26-session cycle,
cancelled ones not counted). In trial mode the bot only replies with the preview marked "(Trial mode)" and changes
nothing. The class spreadsheet links of the old setting are copied once into the class table; the old setting stays as
it is. Also fixed: a pinned control or test group missing once from Zalo's group list is no longer switched off; it
takes two syncs in a row (or the bot being removed from the group).
