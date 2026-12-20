# Nhắc học viên nộp bài / Homework reminders (nudges)

## Mục đích

Vinh đòi bài trong nhóm riêng của từng bạn, theo kế hoạch tuần của lớp: đến hạn bài gì thì nhắc bài đó, còn thiếu gì thì nêu
đúng thứ đó, nộp rồi thì thôi. Mỗi lần một bạn chỉ nhận một tin, chỉ nói về bài của chính bạn ấy.

## Ai dùng

- **Học viên**: nhận tin trong nhóm riêng. Vinh xưng "thầy", gọi "em".
- **GV, TA của lớp, chuyên môn, ban quản lý**: nhờ nhắc cả lớp. **GV, TA của lớp, ban quản lý**: nhờ nhắc một bạn ngay trong
  nhóm của bạn đó, tạm dừng nhắc, báo bạn đi học lại.

## Khi nào chạy

| Lúc | Nhắn gì | Cho ai |
|---|---|---|
| Thứ 2 đến thứ 6, 19:30 | Bài giấy đến hạn hôm nay, bài giấy còn thiếu của mấy hôm trước, và hỏi đã làm xong TAK12, bài trên web của hôm nay chưa; tất cả trong một tin | Bạn còn thiếu hoặc có bài cần hỏi |
| Thứ 2 đến thứ 5, 21:30 | Hỏi lại TAK12, bài trên web của hôm nay | Bạn chưa báo xong, chưa gửi ảnh kết quả |
| Thứ 6, ngay sau bảng tạm thời; chưa có bảng thì 21:00 | Danh sách bài còn thiếu, gồm cả TAK12 và bài trên web; chưa tính bài của thứ 7 | Bạn còn thiếu |
| Thứ 7, 08:00 | Một tin giống nhau | Mọi bạn, khi tuần có bài |
| Chủ nhật, 08:00 | Danh sách bài còn thiếu và giờ chốt | Bạn còn thiếu |
| Tối thứ 7, khi báo cáo buổi học đã lên nhóm | Nộp Workbook trong ngày chủ nhật | Bạn chưa nộp, ở lớp học tối thứ 7 có Workbook hạn chủ nhật |

- "Bài trên web" là Shadowing và bài tóm tắt. Vinh không thấy các bài này và TAK12 được nộp, nên hỏi và tin lời em (xem "em nộp
  rồi" ở [nhận bài nộp](submissions.md)). Khi có danh sách kết quả đầy đủ gửi sau lời em báo mà không có tên em, bài đó lại là thiếu.
- Mỗi lần chạy một lần dù máy khởi động lại. Máy tắt quá giờ đóng thì bỏ, không nhắn muộn; tin buổi sáng ghi lại.
- Nội dung được tính lại đúng lúc gửi, theo kế hoạch mới nhất: thầy cô sửa kế hoạch lúc chiều thì tối nhắc theo bản đã sửa.
- **Không nhắn**: nhóm riêng chưa được xác nhận hoặc gia đình chưa được bật; bạn đang ốm hay đang tạm dừng; bạn vừa gửi ảnh
  trong 24 giờ mà Vinh chưa biết là bài nào; tuần không có bài (tuần nghỉ).
- Sau 20:00 chủ nhật tuần đã chốt: bài nộp muộn hơn không được tính, và không bị đòi tiếp sang tuần sau. Bạn được gia hạn thì
  vẫn được nhắc vào ngày hạn mới.

## Theo quy định nào

BS-1 (§6, §7, §9, §13, §14). Quy trình trợ giảng 3, 5; Điều 11.2, 14.2 (chỗ khác nhau thì theo BS-1).

## Lệnh

| Lệnh (tiếng Việt / English) | Ai, ở đâu | Làm gì |
|---|---|---|
| `nhắc lớp B2.2 nộp bài`, `nhắc B2.2 nộp K12` / `remind B2.2 to hand in` | GV, TA của lớp, chuyên môn, BQL; nhóm giáo viên, nhóm điều hành, tin riêng | Vinh đọc lại tên các bạn sẽ được nhắc, bạn nào không và vì sao; trả lời "ok" thì nhắn riêng từng bạn. Không đăng gì ở nhóm chính. Mỗi lớp một lần một ngày. |
| `nhắc bạn nộp bài` / `remind him to hand in` | GV, TA của lớp, BQL; trong nhóm riêng của học viên, có gọi Vinh | Nhắc ngay bạn của nhóm đó, mỗi ngày một lần, cả khi bạn đang tạm dừng. Chỉ gõ lệnh. |
| `tạm dừng nhắc Minh lớp B2.2`, `… đến 27/12` / `pause nudges for Minh in B2.2` | GV, TA của lớp, BQL | Không nêu ngày: dừng đến khi thầy cô báo bạn đi học lại. Có ngày: đến hết ngày đó (tối đa 60 ngày). |
| `Minh lớp B2.2 đi học lại rồi` / `Minh in B2.2 is back` | GV, TA của lớp, BQL | Nhắc bài lại như thường. |

Tên không rõ thì Vinh hỏi lại, không đoán.

## Tin nhắn mẫu

Trong nhóm riêng, theo `language.family` (mặc định tiếng Việt). Bản tiếng Anh cùng ý ở `templates/nudges/en/`.

- `daily`: "Hiền ơi, hôm nay em nộp Workbook nhé, vở ghi thầy cũng chưa thấy. Em chụp bài gửi vào nhóm này giúp thầy. Còn TAK12
  hôm nay em làm xong chưa? Xong thì em nhắn thầy một câu nhé." (phần nào không có thì bỏ)
- `again`: "Hiền ơi, thầy chưa thấy em báo TAK12. Em làm đến đâu rồi, có chỗ nào khó cần thầy gợi ý không?"
- `friday`: "Hiền ơi, tuần này em còn thiếu Workbook và TAK12. Em cố gắng làm xong trong tối thứ 7 để thầy chấm và thống kê cho
  kịp nhé."
- `saturday`: "Em hoàn thành toàn bộ bài tập trong tuần để giáo viên chấm và thống kê."
- `sunday`: "Hiền ơi, em còn thiếu vở ghi. Em bổ sung trước 20h tối nay giúp thầy nhé, sau giờ đó là chốt tuần rồi."
- `saturday-class`: "Các em hoàn thành Workbook và nạp trong ngày Chủ nhật nhé. (Trước 20h)"
- `nudge` (thầy cô nhờ nhắc): "Hiền ơi, em còn thiếu Workbook (hạn thứ 5, 24/12) nhé. Bài giấy thì em chụp gửi vào nhóm này, bài
  trên web làm xong em nhắn thầy một câu nha."

Hai bài cùng loại thì nêu tên bài thay cho loại bài. Hai câu `saturday` và `saturday-class` là câu của cô Hà, giữ nguyên chữ.

## Duyệt

Nhóm riêng không cần duyệt từng tin. Ở chế độ "cần duyệt", GV của lớp duyệt danh sách các bạn của mỗi lần nhắn; duyệt muộn thì
Vinh tính lại, quá giờ đóng thì không nhắn. Lệnh nhắc cả lớp: người gõ trả lời "ok" cho bản đọc lại của chính mình; trả lời
trong giờ im lặng thì Vinh giữ lại, hết giờ im lặng kiểm tra lại rồi mới nhắn những bài vẫn còn thiếu.

## Chế độ

- **Nháp** (mặc định): mọi tin là bản nháp, có cả cho gia đình chưa bật; tạm dừng, bỏ tạm dừng không đổi gì.
- **Cần duyệt**: xem phần Duyệt.
- **Tự động**: nhắn thẳng, chỉ ở nhóm riêng đã bật.

## Có thể sai ở đâu

- **Kế hoạch tuần chưa vào hệ thống**: không có bài nào thì không nhắn gì.
- **Em nói đã làm mà chưa làm**: Vinh tin lời em cho đến khi có danh sách kết quả.
- **Thầy cô quên báo bạn đi học lại**: bạn không được nhắc nữa. Tin báo ốm gửi nhóm giáo viên có sẵn câu cần nhắn.
- **Báo cáo buổi tối thứ 7 không lên nhóm**: tin Workbook không đi; 08:00 chủ nhật vẫn nêu bài còn thiếu.

## Tắt

Đặt chế độ của "nudges" về "tắt" ở mục Tính năng của Bảng điều khiển. Bạn đang tạm dừng vẫn được ghi nhớ.

## Cài đặt

Phạm vi `nudges` (đổi được cho từng lớp; mặc định trong `packs/linglot/config/defaults.yaml`). `at` là giờ bắt đầu, `until` là quá
giờ đó thì bỏ:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `daily` | thứ 2–6, 19:30–21:00 | Nhắc bài trong ngày (thứ: Trí đổi) |
| `again` | thứ 2–5, 21:30–22:30 | Hỏi lại TAK12, bài trên web (thứ: Trí đổi) |
| `friday` | 21:00–23:00 | `at`: muộn nhất khi chưa có bảng tạm thời |
| `saturday` | 08:00–11:00 | Tin chung |
| `sunday` | 08:00–12:00 | Bài còn thiếu |
| `saturdayClassFrom` | 17:00 | Buổi thứ 7 từ giờ này là lớp học tối |
| `kinds.<loại>` | mọi loại bật, trừ `test` | Loại bài được nhắc, được hỏi |

Giờ chốt tuần là `weekly-stats.weekClosesAt` (20:00).
