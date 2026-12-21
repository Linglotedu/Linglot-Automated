# Lịch học các lớp / Class timetables (classes-timetable)

## Mục đích

**Ai dạy lớp nào (BS-1 §3).** Cô Hiền hoặc cô Hà nhắn trong nhóm điều hành "Lớp B1.7: GV chính cô Lan, trợ giảng cô Mai" (hoặc chỉ một vế). Vinh ghi ngay, không hỏi mã, và đọc lại kèm tên Zalo của người được ghi: "Dạ em ghi lớp B1.7: GV chính là cô Lan (Zalo “Gv - Lan”); trợ giảng là cô Mai (Zalo “Gv - Mai”) ạ." Nhắn lại thì thay người. Tên được tìm trong nhóm "GV <lớp>", nhóm giáo viên chung và nhóm điều hành; trùng tên thì Vinh hỏi, không đoán. Chưa ai trên Zalo có tên đó thì Vinh giữ tên như đã nói, mỗi giờ (7h đến 22h) tìm lại, khi người đó vào nhóm giáo viên thì tự ghi và báo nhóm điều hành.

Mỗi khóa mặc định **24 buổi** (trước là 26); lớp đã nhập giữ số của mình. `ownTab` ("VINH"): tab riêng của Vinh trong file lớp, tự tạo khi cần; `writePeopleTabs` (bật sẵn, tắt được theo lớp): cho Vinh ghi vào tab của giáo viên, không đè lên ô người ta đã gõ.

**Đổi lịch trong chat và file lớp.** Điều vừa nói trong chat luôn thắng, kể cả khi tuần đó đã có trong file: Vinh đổi ngay trong lịch của mình rồi tự sửa đúng ô của những buổi đó trong tab KẾ HOẠCH (ô thầy cô đã gõ cũng sửa, vì vừa được bảo đổi, và báo nhóm giáo viên), và nói đã sửa ô nào. Không ai phải vào file sửa. Sau đó có người sửa ô ấy thì theo file. Khi tính năng còn ở "nháp" (chưa bắt đầu, hoặc đang tạm nghỉ, hoặc lớp chưa được mở) thì lịch mới vẫn có hiệu lực, còn file để yên; Vinh nói rõ là chưa sửa file, và sửa khi được cho bắt đầu, nếu ô vẫn như lúc trước. Tính năng "tắt" thì không ghi, sau này cũng không ghi bù.

 Tab "THỬ NGHIỆM TRỢ GIẢNG" không bao giờ đọc hay ghi.

Bot giữ lịch học của từng lớp: giờ học trong tuần, ngày bắt đầu, buổi nghỉ, đợt nghỉ, GV, TA, link phòng học và bảng
tính của lớp. Từ lịch đó, mỗi đêm bot lập sẵn các buổi học của 14 ngày tới (đánh số buổi trong đợt 26 buổi, không tính
buổi bị hủy). Các tính năng khác của Giai đoạn 1 (nhắc link phòng học, báo cáo buổi học, kế hoạch tuần, nhắc thứ Bảy) đọc
các buổi này, nên một buổi đã hủy hay đã đổi giờ không bao giờ bị nhắc theo giờ cũ.

## Ai dùng

- Ban quản lý (BQL) và quản trị viên gõ lệnh đổi lịch trong nhóm điều hành, nhóm thử nghiệm hoặc nhắn riêng cho bot.
- GV của một lớp hủy hay dời được từng buổi của lớp mình, không cần duyệt; đổi link phòng học của lớp mình thì cần BQL duyệt.
- Người khác gõ các lệnh này nhận một câu từ chối lịch sự, nói ai làm được.
- BQL và quản trị viên nói là đủ: Vinh làm ngay, nói đã làm gì và cách đổi lại, không hỏi thêm ai. Link phòng học do GV
  đổi thì vẫn chờ BQL duyệt (mã #A).

## Khi nào chạy

- Khi có người gõ một lệnh (xem "Lệnh").
- Mỗi đêm lúc 00:05 (cài đặt `generateAt`): lập các buổi học 14 ngày tới cho mọi lớp đang học. Bot tắt lúc 00:05 thì
  việc này chạy bù khi bot bật lại, trong vòng 12 giờ. Việc này chỉ ghi dữ liệu nội bộ nên chạy ở mọi chế độ trừ "tắt".
- Lần chạy đêm đầu tiên còn chép một lần các liên kết bảng tính của lớp từ cài đặt cũ `group-registry.sheets` vào
  bảng các lớp (chỉ cho lớp chưa có bảng tính). Cài đặt cũ giữ nguyên, chỉ để xem; sổ nhóm đọc bảng các lớp trước rồi
  mới tới cài đặt cũ, nên quay về bản Giai đoạn 0 vẫn còn liên kết.

## Theo quy định nào

- Điều 10.1: thời khóa biểu từng lớp theo yêu cầu của cô Hà.
- Điều 8: mỗi đợt 26 buổi (bot đếm buổi trong đợt, bỏ qua buổi bị hủy).

## Lệnh

Không phân biệt hoa thường, có dấu hay không dấu. Ngày giờ theo giờ Việt Nam; giờ học gõ được "19h30", "19:30",
"7h30 tối"; ngày gõ "24/12" hoặc "24/12/2026".

| Việc | Tiếng Việt | Tiếng Anh | Ai gõ |
|---|---|---|---|
| Đổi lịch học | "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau" | "B1.7 moves to Tue, Thu at 19:30 from next week" | BQL, admin |
| Hủy một buổi | "B1.7 nghỉ thứ 5 tuần này" (thêm "vì GV ốm") | "B1.7 no class this Thursday" | BQL, admin, GV của lớp |
| Dời một buổi | "B1.7 buổi thứ 3 tuần này chuyển sang thứ 4 lúc 19h30" | "B1.7 the Tuesday lesson moves to Wednesday at 19:30" | BQL, admin, GV của lớp |
| Đợt nghỉ | "lớp B2.2 nghỉ từ 24/12 đến 31/12" | "B2.2 break from 24/12 to 31/12" | BQL, admin |
| Ngày bắt đầu | "lớp B2.2 bắt đầu từ 4/1" (thêm "buổi 5" nếu lớp đang ở buổi 5 của đợt) | "B2.2 starts on 4/1" | BQL, admin |
| Số buổi một khóa | "IE8 có 28 buổi" | "IE8 has 28 sessions" | BQL, admin |
| GV của lớp | "lớp B2.2 GV là cô Lan" | "B2.2 teacher is Ms Lan" | BQL, admin |
| TA của lớp | "lớp B2.2 TA là bot" hoặc "TA là <tên>" | "B2.2 TA is bot" | BQL, admin |
| Link phòng học | "lớp B2.2 link phòng học https://zoom.us/j/…" | "B2.2 lesson link https://zoom.us/j/…" | BQL, admin, GV của lớp |
| Bảng tính | "lớp B2.2 bảng tính <link bảng tính>" | "B2.2 sheet <spreadsheet link>" | BQL, admin |
| Xem lịch | "lịch lớp B2.2" hoặc "lịch lớp" (mọi lớp) | "timetable B2.2" | BQL, admin |

- **Tên GV, TA.** Cùng cách tìm người với tính năng staff: nhóm giáo viên và nhóm điều hành, còn trong nhóm của lớp chỉ
  người đã có vai trò nhân viên (phụ huynh trùng tên không bao giờ được chọn). Hai người tên đọc giống nhau thì không
  chọn. Bản xem trước ghi 4 ký tự cuối mã Zalo và nhóm tìm thấy người đó. Chưa chắc thì Vinh liệt kê những tên gần giống
  và hỏi là người nào.
- **Câu tự do.** Một yêu cầu không đúng mẫu nhưng gọi bot ("Linglot, B2.2 từ tháng 1 học tối thứ 4 8h") từ BQL hoặc
  admin được đọc bằng AI (loại nhanh) rồi đưa ra đúng bản xem trước như lệnh gõ đúng mẫu. AI không trả lời được thì Vinh
  hỏi còn thiếu gì và giữ lời đã nói trong sổ tay. Câu chat thường không gọi bot không bao giờ được gửi cho AI. "Gọi bot" ở đây là nhắn riêng
  hoặc mở đầu bằng tên bot ("Linglot, …"); nhắc tên (@) hay trả lời trích tin của bot chưa được tính, nên những câu đó
  không được trả lời. Câu tự do chỉ được xét khi mở đầu bằng mã lớp và nói tới ngày, giờ hay lịch học, nghỉ.
  Trên máy phát triển (không phải bản phát hành) bot không tìm thấy mẫu câu hỏi AI, nên Vinh luôn hỏi lại.
- **Link phòng học** là link Zoom (zoom.us) hoặc Google Meet (meet.google.com); gõ "link phòng học", "link Zoom" hay
  "link Meet" đều được.
- **Số buổi mỗi khóa** là của từng lớp: "lớp B2.2 bắt đầu từ 4/1, khóa 20 buổi". Lớp không ghi thì dùng cài đặt
  `cycleLength` (mặc định 26, Điều 8; trung tâm cho biết khóa học 20 buổi, câu hỏi Q-8 còn chờ cô Hà).
- **Nói tự nhiên với Vinh.** "Vinh ơi tuần này lớp B2.2 nghỉ thứ 4 nhé" (việc `class.request`, chỉ BQL, admin, và GV
  cho từng buổi học và link phòng học của lớp mình): Vinh hiểu ngày giờ bằng lời ("mai", "thứ 3 tuần sau", "8 rưỡi tối"),
  làm ngay và nói lại. Một câu nói nhiều điều (lịch, người dạy, số buổi) thì làm hết, trả lời một lần. "lớp B1.7 học mấy giờ" (`class.show`, chỉ đọc) được trả lời ngay. Câu hỏi (có "?", "mấy
  giờ", "khi nào", "when"…) không bao giờ được hiểu là yêu cầu đổi lịch.
- **Gõ sai.** "Xem lịch" chạy luôn khi bot đoán chắc (chỉ để xem). Các lệnh đổi lịch không bao giờ chạy khi đoán: bot
  chỉ nhắc cách gõ đúng.
- Ngày đã qua, ngày lớp không học: Vinh nói rõ và hỏi ngày đúng. Lớp chưa có lịch mà báo nghỉ một hôm: Vinh giữ ngày nghỉ đó, sau này nhập lịch thì hôm đó không có buổi học.

## Tin nhắn mẫu

Mẫu nằm trong `packs/linglot/templates/classes-timetable/vi/` và `.../en/`. Tin vào nhóm điều hành theo cài đặt
`language.control` (mặc định tiếng Việt, một dòng trống, rồi tiếng Anh). Ví dụ (tên lớp bịa):

- Bản xem trước để duyệt (`timetable-preview`):
  ```
  Đổi lịch học lớp B1.7 từ Thứ 2 28/12/2026
  - Lịch cũ: Thứ 2 20:00 (105 phút), Thứ 5 20:00 (105 phút)
  - Lịch mới: Thứ 3 19:30 (105 phút), Thứ 5 19:30 (105 phút)
  - Các buổi từ ngày đó theo lịch cũ được thay bằng buổi theo lịch mới; các buổi trước đó giữ nguyên.
  Trả lời "ok" kèm mã dưới đây để áp dụng, hoặc "không" để hủy.
  ```
  ```
  New timetable for class B1.7 from Mon 28/12/2026
  - Old: Mon 20:00 (105 min), Thu 20:00 (105 min)
  - New: Tue 19:30 (105 min), Thu 19:30 (105 min)
  - Sessions from that day on follow the new timetable; earlier sessions stay as they are.
  Reply "ok" with the code below to apply it, or "no" to cancel.
  ```
- Sau khi duyệt (`timetable-applied`), vào nhóm điều hành: "Đã áp dụng: Đổi lịch học lớp B1.7 từ Thứ 2 28/12/2026" /
  "Applied: New timetable for class B1.7 from Mon 28/12/2026", kèm số buổi đã thêm, đã thay.
- Xem lịch (`timetable-show`): "Lịch lớp B2.2:" / "Timetable of class B2.2:", rồi lịch trong tuần, ngày bắt đầu, GV,
  TA, link phòng học, đợt nghỉ sắp tới và 6 buổi sắp tới (số buổi trong đợt, buổi nghỉ có lý do).
- Ở chế độ thử: cùng bản xem trước, mở đầu "(Chế độ thử)" / "(Trial mode)" và cuối "Chưa thay đổi gì: tính năng lịch
  học đang ở chế độ thử." / "Nothing changed: the class timetables feature is in trial mode."
- Từ chối: "Việc đổi lịch học, GV hay TA của lớp chỉ ban quản lý làm được. …" / "Only the management can change a
  class's timetable, teacher or TA. …"; GV đổi link phòng học lớp khác: "Bạn chỉ đổi được link phòng học của lớp mình dạy. …" /
  "You can only change the lesson link of a class you teach. …".

## Duyệt

Thay đổi do BQL nói thì không cần duyệt. Thay đổi do GV xin (link phòng học) mở một mã #A trong nhóm điều hành; BQL trả lời "#A1 ok" để áp dụng hoặc "#A1 không" để hủy. Mã hết hạn
theo cài đặt `commands.approvalHours` (mặc định 24 giờ). Trả lời "ok" hai lần chỉ áp dụng một lần.

## Chế độ

- **Nháp (shadow, mặc định):** vẫn ghi thật điều được dặn (lịch, giáo viên, link) và lập buổi học mỗi đêm; chỉ không ghi vào file
  lớp và không nhắn nhóm giáo viên.
- **Cần duyệt (confirm) và Tự động (auto):** như nhau: BQL nói thì làm ngay, GV xin thì chờ BQL duyệt.
- Bật cùng mọi tính năng khác bằng "Vinh bắt đầu đi".

## Có thể sai ở đâu

- **Hủy hoặc đổi lịch sau khi các nhắc việc đã được hẹn:** buổi cũ chuyển sang "đã hủy" hoặc "đã thay" (không bị xóa);
  các tính năng khác đọc lịch ngay lúc chạy nên không nhắc theo giờ cũ.
- **Ngày không ghi năm:** bot lấy năm nay, hoặc năm sau nếu ngày đó đã qua hơn 60 ngày. Bản xem trước luôn ghi đủ
  ngày, tháng, năm để người duyệt kiểm tra.
- **Lớp mới:** BQL (hoặc GV của lớp) nói bất cứ điều gì về một mã lớp chưa có thì lớp đó được tạo ngay. Chỉ mã không thể
  có (Z9.99) mới bị báo là không có, kèm các lớp gần giống.
- **AI không trả lời** (chưa có khóa, hết lượt): Vinh hỏi còn thiếu gì và giữ lời đã nói.
- **Không tìm thấy GV, TA theo tên:** Vinh giữ tên và tìm lại mỗi giờ trong nhóm giáo viên, nhóm điều hành.

## Tắt

Đặt chế độ của "classes-timetable" về "tắt" ở mục Tính năng của Bảng điều khiển. Khi tắt, bot không nhận lệnh đổi lịch
và không lập thêm buổi mới; các buổi đã lập giữ nguyên, nên các tính năng nhắc việc chỉ còn chạy tới hết 14 ngày đã lập.

## Cài đặt

Phạm vi `classes-timetable` (mặc định trong `packs/linglot/config/defaults.yaml`):

- `generateAt` "00:05": giờ lập các buổi học mỗi đêm. Sửa được ở Bảng điều khiển, mục Cài đặt, "Sửa cài đặt"
  ("Giờ lập lịch các buổi học mỗi đêm").
- `horizonDays` 14: số ngày lập trước.
- `defaultDurationMin` 105: thời lượng một buổi khi lệnh không ghi.
- `cycleLength` 26: số buổi một đợt cho lớp tạo bằng lệnh (Điều 8).
