# Lịch học các lớp / Class timetables (classes-timetable)

## Mục đích

Vinh giữ lịch của từng lớp: giờ học trong tuần, ngày bắt đầu, buổi nghỉ, đợt nghỉ, ai dạy (GV chính, trợ giảng), link phòng học
và file của lớp. Mỗi đêm Vinh lập sẵn các buổi học 14 ngày tới (đánh số buổi trong khóa, không tính buổi hủy). Các tính năng khác
đọc các buổi này, nên buổi đã hủy hay đổi giờ không bao giờ bị nhắc theo giờ cũ.

**Ai dạy lớp nào.** Ban quản lý nhắn trong nhóm điều hành "Lớp B1.7: GV chính cô Lan, trợ giảng cô Mai" (hoặc một vế). Vinh ghi
ngay và đọc lại kèm tên Zalo của người được ghi. Tên được tìm trong nhóm "GV <lớp>", nhóm giáo viên chung và nhóm điều hành
(phụ huynh trùng tên không bao giờ được chọn); trùng tên thì Vinh hỏi. Chưa ai trên Zalo có tên đó thì Vinh giữ tên, mỗi giờ
(7h–22h) tìm lại, khi người đó vào nhóm giáo viên thì tự ghi và báo nhóm điều hành.

**Vinh tự đọc cả lớp** (`class.read`) khi lưu link file, khi file mới mở được hay danh sách trong file thay đổi, và trước khi bắt đầu
với lớp: nhóm Zalo, học viên, lịch theo KẾ HOẠCH, ngày bắt đầu (buổi 1 đầu tiên trong file), GV và trợ giảng (từ file và nhóm giáo
viên). Điều Vinh tự suy ra không bao giờ đè lên lời người nói. Lưu link xong Vinh nói đã thấy gì, còn thiếu gì; không mở được file thì
nói rõ và nêu địa chỉ cần chia sẻ. Đổi sang file khác thì kế hoạch từ hôm nay của file cũ và những gì đang chờ ghi vào đó được bỏ.

**Chat thắng file.** Điều vừa nói trong chat có hiệu lực ngay, kể cả khi tuần đó đã có trong file: Vinh đổi lịch của mình rồi sửa
đúng ô của những buổi đó trong tab KẾ HOẠCH và nói đã sửa ô nào. Sau đó có người sửa ô ấy thì theo file. Ở "nháp" lịch mới vẫn có
hiệu lực nhưng file để yên; Vinh sửa khi được bắt đầu, nếu ô vẫn như cũ. Tab "THỬ NGHIỆM TRỢ GIẢNG" không bao giờ đọc hay ghi.

## Ai dùng

- **Ban quản lý (BQL), quản trị viên**: mọi thay đổi; nói là đủ, Vinh làm ngay và nói cách đổi lại.
- **GV của lớp**: hủy hay dời buổi của lớp mình; đổi link phòng học thì chờ BQL duyệt.
- Người khác: một câu từ chối lịch sự, nói ai làm được.

## Khi nào chạy

- Khi có người nói (lệnh hoặc lời thường).
- Mỗi đêm 00:05 (`generateAt`): lập buổi học 14 ngày tới; bot tắt thì chạy bù trong 12 giờ. Chạy ở mọi chế độ trừ "tắt".

## Theo quy định nào

Điều 10.1 (thời khóa biểu từng lớp); BS-1 §12 (số buổi một khóa).

## Lệnh

Nói tự nhiên là đủ ("Vinh ơi tuần này lớp B2.2 nghỉ thứ 4 nhé"); Vinh hiểu ngày giờ bằng lời ("mai", "thứ 3 tuần sau",
"8 rưỡi tối"), một câu nói nhiều điều thì làm hết. Câu hỏi ("lớp B1.7 học mấy giờ") được trả lời, không bao giờ bị hiểu là đổi lịch.

| Việc | Ví dụ (tiếng Việt / English) | Ai |
|---|---|---|
| Đổi lịch học | "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau" / "B1.7 moves to Tue, Thu at 19:30 from next week" | BQL |
| Hủy một buổi | "B1.7 nghỉ thứ 5 tuần này" / "B1.7 no class this Thursday" | BQL, GV của lớp |
| Dời một buổi | "B1.7 buổi thứ 3 tuần này chuyển sang thứ 4 lúc 19h30" / "B1.7 the Tuesday lesson moves to Wednesday at 19:30" | BQL, GV của lớp |
| Đợt nghỉ | "lớp B2.2 nghỉ từ 24/12 đến 31/12" / "B2.2 break from 24/12 to 31/12" | BQL |
| Ngày bắt đầu, số buổi | "lớp B2.2 bắt đầu từ 4/1, khóa 20 buổi" / "B2.2 starts on 4/1" | BQL |
| Ai dạy | "Lớp B2.2: GV chính cô Lan, trợ giảng cô Mai" / "B2.2 teacher is Ms Lan" | BQL |
| Link phòng học (Zoom, Meet) | "lớp B2.2 link phòng học https://zoom.us/j/…" / "B2.2 lesson link …" | BQL, GV của lớp |
| File của lớp | "lớp B2.2 bảng tính <link>" / "B2.2 sheet <link>" | BQL |
| Đọc lại cả lớp | "file B1.9 cô chia sẻ rồi đó, em đọc lại đi" / "I have shared the file of B1.9, read it again" | BQL |
| Xem lịch | "lịch lớp B2.2" / "timetable B2.2" | BQL |

Ngày đã qua hoặc lớp không học hôm đó: Vinh nói rõ và hỏi ngày đúng. Lớp chưa có lịch mà báo nghỉ một hôm: ngày nghỉ được giữ.

## Tin nhắn mẫu

`packs/linglot/templates/classes-timetable/` (nhóm điều hành, `language.control`): bản xem trước khi GV xin đổi
(`timetable-preview`), "Đã áp dụng: …" / "Applied: …" (`timetable-applied`), xem lịch (`timetable-show`: lịch trong tuần, ngày
bắt đầu, GV, TA, link, đợt nghỉ, 6 buổi sắp tới).

## Duyệt

BQL nói thì không cần duyệt. GV đổi link phòng học mở một mã #A trong nhóm điều hành; BQL trả lời "#A1 ok" hoặc "#A1 không".

## Chế độ

- **Nháp (mặc định):** vẫn ghi điều được dặn và lập buổi học; không ghi vào file lớp, không nhắn nhóm giáo viên.
- **Cần duyệt, tự động:** như nhau. Bật cùng các tính năng khác bằng "Vinh bắt đầu đi".

## Có thể sai ở đâu

- **Ngày không ghi năm:** lấy năm nay, hoặc năm sau nếu ngày đó đã qua hơn 60 ngày.
- **Lớp mới:** nói về một mã lớp chưa có thì lớp được tạo ngay; chỉ mã không thể có (Z9.99) mới bị báo, kèm các lớp gần giống.
- **AI không trả lời:** Vinh hỏi còn thiếu gì và giữ lời đã nói.
- **Không tìm thấy GV, TA theo tên:** Vinh giữ tên và tìm lại mỗi giờ.

## Tắt

Đặt chế độ của "classes-timetable" về "tắt" ở mục Tính năng của Bảng điều khiển. Không nhận lệnh đổi lịch, không lập buổi mới,
không ghi file (sau này cũng không ghi bù); các buổi đã lập còn tới hết 14 ngày.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `generateAt` | 00:05 | Giờ lập các buổi học mỗi đêm |
| `horizonDays` | 14 | Số ngày lập trước |
| `defaultDurationMin` | 105 | Thời lượng một buổi khi không nói |
| `cycleLength` | 24 | Số buổi một khóa cho lớp không tự ghi |
| `newCycleLength`, `newCycleFrom` | 26, 2026-12-01 | Khóa mở từ ngày này có 26 buổi |
| `ownTab` | VINH | Tab riêng của Vinh trong file lớp, tự tạo khi cần |
| `writePeopleTabs` | bật | Cho Vinh ghi vào tab của giáo viên, không đè ô người ta đã gõ (tắt được theo lớp) |
