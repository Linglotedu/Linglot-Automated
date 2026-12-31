# Nhắc học viên nộp bài / Homework reminders (nudges)

Vinh nhắc trong nhóm riêng của từng bạn đúng những bài còn thiếu theo kế hoạch tuần; nộp rồi thì thôi. Không đăng gì ở nhóm chính.

Quy định: BS-1 §6, §7, §9, §13, §14; BS-2; BS-4 đến BS-6; Điều 11.2, 14.2.

## Khi nào chạy

- Thứ 2–6, 19:30: mọi bài còn thiếu tới hôm nay. Vở ghi của buổi học tối đó thì từ hôm sau mới nhắc. Vở chữa có hạn thứ 2 đến thứ 4 là của tuần trước, tin nhắc nói rõ.
- Mỗi bạn một tin nhắc bài một ngày: hôm đó thầy cô đã nhờ Vinh nhắc rồi thì Vinh không tự nhắc nữa.
- Thứ 6, sau bảng tạm thời (muộn nhất 21:00): bạn còn thiếu mà chưa được nhắc hôm đó.
- Thứ 7, 08:00: một câu chung cho mọi bạn. 19:30: bạn đã được cho nộp muộn.
- Chủ nhật, 09:00: bài còn thiếu và hạn chốt tối đó.
- [Tuần mới nhận lớp hoặc mới vào nhóm của bạn đó](submissions.md#lưu-ý): chỉ hỏi vào thứ 6 và chủ nhật, "em còn bài nào chưa nộp thì gửi", không nói là thiếu.
- Lớp tối thứ 7: khi báo cáo buổi học lên, nhắc nộp Workbook trong chủ nhật.

## Lệnh

Giáo viên, trợ giảng của lớp và ban quản lý; chuyên môn chỉ được nhờ nhắc, không tạm dừng.

- "nhắc lớp B2.2 nộp bài" (remind B2.2): Vinh đọc lại ai được nhắc, chờ "ok". Bạn đã có tin hôm đó thì bỏ qua; thầy cô gọi đích danh thì Vinh hỏi lại và nói rõ đó là lần thứ hai.
- Trong nhóm riêng: "Vinh nhắc bạn nộp bài nhé" (please remind them).
- "tạm dừng nhắc Minh đến 27/12" / "Minh đi học lại rồi" (pause nudges / Minh is back).

## Lưu ý

- Không nhắn: lớp [đang nghỉ](../architecture.md#3-what-every-feature-shares); nhóm riêng chưa xác nhận hoặc gia đình chưa bật; bạn đang tạm dừng; bạn vừa gửi ảnh trong 24 giờ chưa rõ bài nào, hoặc có ảnh Vinh chưa đọc được vì AI ngừng.
- Workbook làm trên [trang bài tập](homework-site.md): nhà nào đã nhận link thì tin nhắc nói rõ làm ở đâu; `nameSite` bật điều đó cho cả lớp. Chưa có link thì tin vẫn như cũ, ảnh gửi vào nhóm cũng được tính. Trang không trả lời thì không nhắc Workbook.
- Em báo, hoặc thầy cô ghi trong file lớp, là đã nộp thì thôi nhắc bài đó: xem [nhận bài nộp](submissions.md). Ai được nộp muộn: xem [chuyển lời](handoff.md).
- Nhờ ngay trong nhóm riêng của bạn thì nhắc cả khi bạn đang tạm dừng; nhắc cả lớp thì không.
- Tạm dừng không ghi ngày thì kéo đến khi thầy cô báo đi học lại; có ngày thì tối đa 60 ngày.
- Ở "nháp" tin tự nhắc là bản nháp; lệnh đã được đồng ý thì gửi thật.

## Cài đặt

Đổi được cho từng lớp; quá giờ `until` thì bỏ.

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `daily` | thứ 2–6, 19:30–21:00 | Nhắc trong ngày |
| `again` | không ngày nào, 21:30–22:30 | Hỏi lại TAK12, bài web |
| `friday` | 21:00–23:00 | Nhắc thứ 6 |
| `saturday` / `sunday` | 08:00–11:00 / 09:00–12:00 | Cuối tuần |
| `saturdayClassFrom` | 17:00 | Từ giờ này là lớp tối |
| `nameSite` | tắt | Tin nhắc Workbook ghi địa chỉ trang bài tập |
| `kinds.<loại>` | bật, trừ `test` | Loại bài được nhắc |

Giờ chốt tuần: `weekly-stats.weekClosesAt` (20:00).
