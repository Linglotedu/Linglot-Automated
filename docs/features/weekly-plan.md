# Kế hoạch tuần / Weekly plan (weekly-plan)

## Mục đích

Vinh làm theo kế hoạch thầy cô ghi trong file THEO DÕI HỌC TẬP của lớp: ngày nào học, mấy giờ, hôm nào nộp bài gì. 8h sáng chủ nhật
Vinh lên sẵn kế hoạch tuần mới để thầy cô chỉ phải xem, sửa và đăng.

## Ai dùng

- Giáo viên và trợ giảng: ghi và sửa kế hoạch trong file như vẫn làm; nhận lời nhắn ở nhóm giáo viên của lớp.
- Các phần khác của Vinh (nhắc lịch học, đòi bài, thống kê, nhắc thi) lấy giờ học và bài tập từ đây.

## Khi nào chạy

- **10 phút một lần, mỗi lớp:** đọc tab KẾ HOẠCH (và tab VINH).
- **8h chủ nhật:** lên kế hoạch tuần mới và nhắn nhóm giáo viên kèm link; máy tắt thì làm bù đến 13h30.
- **Khi giáo viên đăng kế hoạch lên nhóm chính** (chữ hoặc ảnh): thôi nhắc đăng và so với file một lần.
- **Hỏi thầy cô về file:** từ 7h đến 22h30.

### Vinh đọc file thế nào

- Tìm tuần theo **ngày ghi ở tiêu đề**, không theo số tuần hay vị trí.
- Trong ô từng ngày: buổi học và giờ ("HỌC BUỔI 12 lúc 20h30"; không có giờ thì lấy giờ buổi trước và hỏi lại), bài đến hạn ("Nộp …":
  Workbook, TAK12, Shadowing, bài viết, tóm tắt, các quyển vở, bài bổ trợ), ngày thi, "Nghỉ học". Bài không ghi thì không đòi.
  Chữ lạ thì AI đọc một lần; chỉ nhận bài có đúng chữ trong ô.
- Hạn là hết ngày đó (23:59); thứ 7 theo `saturdayDeadline`, chủ nhật theo giờ chốt tuần (20:00).
- **Lời nói trong chat thắng file.** Ban quản lý (hoặc giáo viên của lớp, với từng buổi) bảo hủy, dời, đổi giờ thì Vinh theo ngay và
  sửa đúng ô của buổi đó ([classes-timetable](classes-timetable.md)). Sau đó có người sửa ô ấy thì theo file.
- Buổi trong file cũng là lịch của lớp: chưa ai gõ thời khóa biểu thì thứ và giờ lấy từ đây.
- Không biết nhắn thầy cô nào của lớp thì câu hỏi về file và tin báo kế hoạch vào nhóm vận hành, một lần.
- Lớp chưa có file: theo thời khóa biểu gõ bằng lệnh.

### Lên kế hoạch tuần mới

Vinh chép tuần học bình thường gần nhất, giữ nguyên chữ thầy cô, số tuần và số buổi cộng 1, ngày theo lịch thật. Buổi trước bị hủy thì
không cộng số buổi; hết khóa thì đánh lại từ buổi 1; tuần có lễ thì hỏi lớp có nghỉ không; ngày trong kỳ nghỉ đã báo ghi "Nghỉ học";
thầy cô đã ghi sẵn tuần đó thì chỉ mời xem và đăng. Bảng mới ghi phía dưới tuần cũ trong tab KẾ HOẠCH, hoặc tab **VINH** nếu lớp tắt
"Cho Vinh ghi vào các tab của giáo viên". Vinh không đè lên ô người khác đã ghi.

## Theo quy định nào

BS-1 (§11 kế hoạch tuần và file lớp; §14 đăng trước 13h30).

## Lệnh

Không có. Thầy cô sửa thẳng trong file.

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/weekly-plan/` (`plan-ready`, `plan-none`, `plan-questions`), vào nhóm giáo viên, gắn thẻ giáo viên
chính. Ví dụ `plan-ready`: "Cô Lan ơi, em lên kế hoạch tuần 28/12 - 03/01 cho lớp B1.9 rồi ạ: buổi 13 Thứ 3 (29/12) lúc 20:00. … Thầy cô
đăng lên nhóm chính trước 13:30 giúp em nhé."

Vinh hỏi về file (mọi chỗ trong một tin, mỗi chỗ một lần) khi: ngày, số tuần, số buổi sai, trùng hoặc nhảy; một buổi biến mất, chuyển
ngày hoặc đổi giờ quá 2 tiếng; một ngày đang có việc bị xóa trống (thấy ở hai lần đọc liền nhau); buổi không ghi giờ; kế hoạch đăng ở
nhóm chính khác file. Nhắc đăng kế hoạch do [teacher-watch](teacher-watch.md) gửi.

## Duyệt

Không có. Vinh không đăng gì vào nhóm chính.

## Chế độ

Bắt đầu ở "nháp": vẫn đọc file và làm theo, nhưng không ghi vào file và không gửi tin. "Tự động": ghi và nhắn.

## Có thể sai ở đâu

- **Không mở được file**: theo bản đọc lần trước, tự thử lại; 6 lần liền không được thì báo ban quản lý.
- **Ghi vào file lỗi**: Vinh nói thật là chưa ghi được và thử lại sau.
- **Ảnh mờ hoặc AI không trả lời**: không so; thầy cô vẫn được nhắc đăng.
- **Dời lịch thi sang tuần chưa có trong file**: ngày cũ còn giữ đến khi có ngày mới.

## Tắt

Đặt chế độ của "weekly-plan" về "tắt" ở mục Tính năng. Không ai lên kế hoạch tuần mới, thay đổi trong file không tới được lời nhắc.

## Cài đặt

Phạm vi `weekly-plan`, đặt riêng được cho từng lớp:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `copyAt` / `postBefore` | chủ nhật 08:00 / 13:30 | lên kế hoạch mới; giờ thầy cô cần đăng |
| `readEveryMinutes` | 10 | nhịp đọc file |
| `askFrom` / `askUntil` | 07:00 / 22:30 | giờ được hỏi thầy cô |
| `oddHours` | 2 | đổi giờ quá mấy tiếng thì hỏi |
| `checkWeeksBack` / `pictureReads` | 4 / 3 | số tuần xét lỗi; số ảnh nhìn mỗi tuần |
| `saturdayDeadline` | 23:59 | hạn nộp tối thứ 7 |
| `holidays` | (các ngày lễ) | ngày âm lịch cần ghi thêm mỗi năm |
