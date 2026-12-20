# Nhắc học sinh vắng, vào muộn / Late and absent students (late-students)

## Mục đích

Khi vào ca dạy, giáo viên nhắn lên nhóm GV LINGLOT ONLINE em nào vắng hoặc vào muộn. Linglot đọc tin đó và nhắn ngay vào
nhóm riêng của em, kèm link học hôm nay, để em vào lớp được. Linglot chỉ đọc nhóm GV LINGLOT ONLINE, không bao giờ viết vào đó.

## Ai dùng

- Giáo viên: chỉ cần nhắn điểm danh như vẫn làm ("B2.11 vắng Minh ạ", "An, Bình vào muộn ạ"). Họ nhận tin ở nhóm giáo viên
  của lớp khi cần hỏi lại tên, khi gia đình trả lời lý do, hoặc khi 10 phút không ai trả lời.
- Học sinh và phụ huynh: nhận một tin trong nhóm riêng của em, nếu cô Hà hoặc cô Hiền đã báo gia đình đó (bật nhóm riêng).
- BQL: không phải làm gì; ở chế độ "cần duyệt" được hỏi trước mỗi tin gửi học sinh.

## Khi nào chạy

Mỗi tin trong nhóm GV LINGLOT ONLINE và trong nhóm giáo viên của lớp được đọc khi nó đến; mỗi phút bot xem em nào đã nhắn mà chưa
có tin lại. Tin báo chỉ được tính từ 15 phút trước giờ học đến hết giờ học (`startsBeforeMin`); tin cũ hơn 20 phút (bot tắt máy
lúc đó) bị bỏ qua, vì thà mất một tin còn hơn gửi muộn hay gửi hai lần.

1. **Đọc tin.** Tin báo "vắng", "nghỉ", "muộn", "chưa vào" kèm tên em (và mã lớp nếu có). Không nêu lớp thì lấy lớp đang học lúc
   đó, ưu tiên lớp của người viết. Nhiều tên một tin được ("Khôi, An và Hân vào muộn"). "Đủ ạ", "không ai vắng", tin về việc
   khác, hay tin nói về chính giáo viên thì không làm gì.
2. **Em có phép thì không nhắn:** "vắng có phép", "nghỉ vì ốm", em mà gia đình đã báo nghỉ cho Vinh trong ngày, hoặc em đang tạm
   nghỉ dài ngày.
3. **Chọn em.** Chỉ nhắn khi chắc đúng em đó, và chỉ khi người báo có vai trò giáo viên/quản lý (của bất kỳ lớp nào); người chưa có vai trò thì Linglot hỏi nhóm giáo viên chứ không nhắn em. Chỉ đọc nhóm GV LINGLOT ONLINE và nhóm giáo viên đã được người xác nhận. Hai em cùng tên (hai bạn tên Minh), tên gần giống, hoặc không thấy trong lớp: Linglot
   hỏi nhóm giáo viên của lớp, chưa nhắn em nào; giáo viên trả lời họ tên đầy đủ trong nhóm đó (trong 30 phút) thì Linglot nhắn đúng em ấy.
4. **Nhắn em một lần mỗi buổi**, vào nhóm riêng đã bật của em. Link là link giáo viên gửi hôm nay vào nhóm chính của lớp; chưa có
   thì dùng link cố định của lớp; chưa có cả hai thì hỏi nhóm giáo viên và không nhắn em.
5. **Sau đó:** giáo viên báo "Khôi vào rồi", hoặc em/gia đình nhắn "em vào ngay ạ" thì dừng. Gia đình nhắn lý do thì báo
   nhóm giáo viên ngay, nguyên văn lời gia đình, rồi dừng. 10 phút (`silenceMin`) không ai trả lời hay vào lớp thì báo nhóm giáo
   viên một lần. Hết giờ học thì không nói gì thêm.

## Theo quy định nào

BS-1, mục 6 và mục 12 của văn bản yêu cầu vận hành (nhắc em vắng, muộn; chỉ đọc nhóm GV LINGLOT ONLINE; không đoán tên).
Cài đặt: xem `_source` trong `packs/linglot/config/defaults.yaml`.

## Lệnh

Không có. Tính năng tự chạy từ tin điểm danh.

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/late-students/vi/` và `.../en/`. Tin cho học sinh theo `language.family`, tin cho giáo viên
theo `language.staff` (tên bịa):

- Cho em, `late-notify`, vào nhóm riêng:
  ```
  Khôi ơi, lớp mình đang học rồi, em vào lớp ngay nhé: https://zoom.us/j/1234567890
  Nếu em bận hoặc không vào được, em hoặc gia đình nhắn lại giúp ở đây nhé.
  ```
  ```
  Khôi, the class has started. Please join now: https://zoom.us/j/1234567890
  If you are busy or cannot join, please let us know here (you or your family).
  ```
- Hỏi tên, `late-ask-which`, vào nhóm giáo viên: "Em đọc tin điểm danh lớp B2.11: "Minh" có thể là: Lê Đức Minh, Vũ Văn Minh. …"
  / "… "Minh" could be: …". Không thấy tên: `late-ask-unknown`. Chưa có link: `late-ask-link`.
- Báo giáo viên: `late-silence` ("Em đã nhắn Trần Gia Hân (lớp B2.11) lúc 20:00 nhưng 10 phút rồi chưa thấy bạn ấy trả lời hay vào
  lớp.") và `late-reason` (lời gia đình, nguyên văn).

## Duyệt

Chế độ "cần duyệt": BQL được hỏi ở phòng điều khiển trước tin gửi học sinh (`late-approval`). Tin cho giáo viên không cần duyệt.
Nhóm GV LINGLOT ONLINE không bao giờ nhận tin, ở bất kỳ chế độ nào.

## Chế độ

- **Nháp (shadow, mặc định):** đọc tin và ghi nhớ, nhưng mọi tin chỉ là bản nháp (xem ở Bảng điều khiển); chưa em nào, chưa giáo
  viên nào nhận gì.
- **Cần duyệt (confirm):** BQL duyệt từng tin gửi học sinh.
- **Tự động (auto):** nhắn học sinh ngay. Chỉ bật khi cô Hà đồng ý.
- **Tắt:** không đọc, không làm gì.

## Có thể sai ở đâu

- Giáo viên viết tên theo cách lạ, hoặc nhiều ý trong một câu: bot bỏ qua hoặc hỏi nhóm giáo viên, không đoán. Giáo viên nhắn lại tên
  đầy đủ hoặc nhắn em trực tiếp.
- Lớp học cùng giờ với lớp khác, tin không nêu mã lớp: ưu tiên lớp của người viết; nếu vẫn không rõ thì tên phải trùng đúng một em.
  Không xác định được lớp thì có cảnh báo (không ở chế độ nháp), không nhắn ai.
- Nhóm riêng chưa bật hoặc em có hai nhóm riêng: không nhắn em đó, không báo gì (nhóm riêng im lặng là quy định).
- Bot tắt máy lúc giáo viên báo: tin bị bỏ qua nếu cũ hơn 20 phút; không gửi bù.
- Link xuất hiện sau khi giáo viên báo: bot đã hỏi nhóm giáo viên và không tự nhắn lại em (thà mất tin còn hơn gửi hai lần).
- Một em chỉ được nhắn một lần mỗi buổi học, dù giáo viên báo lại.

## Tắt

Đặt chế độ của "late-students" về "tắt" ở mục Tính năng của Bảng điều khiển.

## Cài đặt

Phạm vi `late-students` (mặc định trong `packs/linglot/config/defaults.yaml`; đặt riêng được cho từng lớp):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `startsBeforeMin` | 15 | Tin báo vắng, muộn được tính từ số phút này trước giờ học đến hết giờ học |
| `silenceMin` | 10 | Số phút em không trả lời hay vào lớp thì báo nhóm giáo viên |
| `maxAgeMin` | 20 | Tin cũ hơn số phút này (bot tắt máy lúc đó) bị bỏ qua |

---

## English summary

When a teacher reports a student absent or late in GV LINGLOT ONLINE ("B2.11 vắng Minh ạ"), Linglot writes once, at once, in that
student's private group with today's lesson link (the one a teacher posted in the class's main group today, else the class's fixed link).
It reads GV LINGLOT ONLINE only and never writes there. Nothing is sent for a student with leave ("có phép", an absence notice from the
family, a pause), for "đủ ạ", or for talk about anything else; nothing is sent to a private group that is not switched on. A name it is
not sure of (two students called Minh, or nobody of that name) is asked in the class's teacher group, which can answer with the full
name; it never guesses. "Vào rồi" from a teacher, or "em vào ngay" from the family, ends the wait; a reason from the family, or 10
minutes of silence, goes to the teacher group once. Everything is a draft in shadow mode.
