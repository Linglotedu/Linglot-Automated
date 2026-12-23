# Nhắc học sinh vắng, vào muộn / Late and absent students (late-students)

## Mục đích

Khi vào ca dạy, giáo viên nhắn lên nhóm GV LINGLOT ONLINE em nào vắng hoặc vào muộn. Vinh đọc tin đó và nhắn ngay vào nhóm riêng của
em, kèm link học hôm nay, để em vào lớp. Tính năng này chỉ đọc nhóm GV LINGLOT ONLINE, không viết vào đó
(tin điểm danh từ Zoom là việc của [zoom-attendance](zoom-attendance.md)).

English: a teacher's absent/late line in GV LINGLOT ONLINE reaches the student's private group once, with today's lesson link.

## Ai dùng

- Giáo viên: nhắn điểm danh như vẫn làm ("B2.11 vắng Minh ạ", "An, Bình vào muộn ạ"). Nhận tin ở nhóm giáo viên của lớp khi cần hỏi lại
  tên, khi gia đình trả lời lý do, hoặc khi 10 phút không ai trả lời.
- Học sinh và phụ huynh: một tin trong nhóm riêng của em, trừ nhà đã bị tắt nhắn.

## Khi nào chạy

Tin báo được tính từ 15 phút trước giờ học đến hết giờ (`startsBeforeMin`); tin cũ hơn 20 phút (bot tắt máy lúc đó) bị bỏ qua.

1. **Đọc tin.** Tin báo vắng, nghỉ, muộn, chưa vào kèm tên em (và mã lớp nếu có; không có thì lớp đang học lúc đó, ưu tiên lớp của người
   viết). "Đủ ạ", tin về việc khác hay về chính giáo viên thì không làm gì.
2. **Em có phép thì không nhắn:** vắng có phép, gia đình đã báo nghỉ trong ngày, hoặc em đang tạm nghỉ.
3. **Chọn em.** Chỉ nhắn khi chắc đúng em đó và người báo có vai trò giáo viên hay quản lý. Hai em cùng tên, tên gần giống hoặc không thấy
   trong lớp: Vinh hỏi nhóm giáo viên, giáo viên trả lời họ tên đầy đủ (trong 30 phút) thì nhắn đúng em ấy.
4. **Nhắn em một lần mỗi buổi**, kèm link giáo viên gửi hôm nay vào nhóm chính, không có thì link cố định của lớp; chưa có link thì hỏi
   nhóm giáo viên và không nhắn em.
5. **Sau đó:** giáo viên báo em đã vào, hoặc em/gia đình nói sẽ vào thì dừng. Gia đình nêu lý do thì báo nhóm giáo viên nguyên văn.
   10 phút (`silenceMin`) không ai trả lời hay vào lớp thì báo nhóm giáo viên một lần.

## Theo quy định nào

BS-1 §6, §12 (nhắc em vắng, muộn; chỉ đọc nhóm GV LINGLOT ONLINE; không đoán tên).

## Lệnh

Không có. Tính năng tự chạy từ tin điểm danh.

## Tin nhắn mẫu

`packs/linglot/templates/late-students/` (`language.family` cho em, `language.staff` cho giáo viên). Cho em (`late-notify`):

```
Khôi ơi, lớp mình đang học rồi, em vào lớp ngay nhé: https://zoom.us/j/1234567890
Nếu em bận hoặc không vào được, em hoặc gia đình nhắn lại giúp ở đây nhé.
```
```
Khôi, the class has started. Please join now: https://zoom.us/j/1234567890
If you are busy or cannot join, please let us know here (you or your family).
```

Cho giáo viên: `late-ask-which`, `late-ask-unknown`, `late-ask-link`, `late-silence`, `late-reason`, `late-excused` (các bạn đã xin nghỉ, trước giờ học 15 phút).

## Duyệt

Không cần. Ở "cần duyệt", ban quản lý được hỏi trước mỗi tin gửi học sinh.

## Chế độ

Bắt đầu ở "nháp": đọc tin và ghi nhớ, mọi tin là bản nháp.

## Có thể sai ở đâu

- Tên viết lạ hoặc nhiều ý trong một câu: bỏ qua hoặc hỏi nhóm giáo viên, không đoán.
- Không xác định được lớp: cảnh báo, không nhắn ai.
- Nhóm riêng chưa bật hoặc em có hai nhóm riêng: không nhắn em đó.
- Link đến sau khi đã hỏi nhóm giáo viên: không tự nhắn lại em (thà mất tin còn hơn gửi hai lần).

## Tắt

Đặt chế độ của "late-students" về "tắt" ở mục Tính năng của Bảng điều khiển.

## Cài đặt

Đặt riêng được cho từng lớp:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `startsBeforeMin` | 15 | Tin báo được tính từ số phút này trước giờ học đến hết giờ |
| `silenceMin` | 10 | Số phút em không trả lời hay vào lớp thì báo nhóm giáo viên |
| `maxAgeMin` | 20 | Tin cũ hơn số phút này bị bỏ qua |
| `excusedBeforeMin` | 15 | Trước giờ học bấy nhiêu phút thì báo nhóm giáo viên những bạn đã xin nghỉ; 0 là không báo |
