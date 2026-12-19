# Họp chuyên môn thứ 3 / Tuesday staff meeting (meetings)

## Mục đích

Họp chuyên môn 21h30 tối thứ Ba (khi có triệu tập) là việc bắt buộc của GV và TA (Điều 5.1), và ai không dự được hoặc đến
muộn phải nhắn xin phép trước (Điều 5.2). Tính năng này làm thay phần việc lặt vặt: BQL gõ một câu để triệu tập, Linglot
đăng thông báo vào nhóm giáo viên, nhắc hai lần, ghi lại ai đã xin phép và báo cho BQL trước giờ họp; sau họp BQL cho biết
ai vắng, ai muộn thì Linglot ghi thành sự việc theo Điều 22 để BQL quyết định. Linglot không bao giờ ghi số tiền trừ.

## Ai dùng

- BQL và quản trị viên: gõ lệnh trong nhóm điều hành (hoặc nhắn riêng cho bot), duyệt thông báo và bảng điểm danh (mã #A).
- GV, TA và nhân viên trong nhóm giáo viên: đọc thông báo và nhắc; nhắn riêng cho bot để xin phép. Người không phải BQL gõ
  các lệnh trên được trả lời lịch sự rằng chỉ ban quản lý làm được (người chưa có vai trò nào thì bot như mọi tính năng khác
  không trả lời).

## Khi nào chạy

- **Khi BQL gõ lệnh** (xem "Lệnh").
- **Mỗi phút** bot xem buổi họp đã triệu tập của hôm nay (và hôm qua, để ghi "bỏ qua" nếu bot tắt qua giờ). Mỗi việc chạy
  đúng một lần cho mỗi buổi họp, kể cả khi bot khởi động lại; việc quá giờ đóng (giờ họp, 21:30) thì bỏ, không làm muộn, và được
  ghi "bỏ qua" cho bản tin sáng nêu tên:
  - **20:30** (`reminders[0]`) nhắc lần 1 vào nhóm giáo viên;
  - **21:20** (`reminders[1]`) nhắc lần 2;
  - **21:25** (`excusesAt`) một tin vào nhóm điều hành: ai đã xin phép (vắng hay muộn, kèm lời của họ) hoặc "Không ai xin phép".
  Việc nào đã đến giờ trước khi buổi họp được triệu tập thì không làm (ví dụ triệu tập lúc 21:00 thì không có nhắc lúc 20:30).
- **Lời xin phép:** tin nhắn riêng gửi bot trong ngày họp, trước giờ họp, của một người trong nhóm giáo viên (hoặc nhân viên của
  một lớp đang hoạt động), có "xin phép" cùng "vắng", "muộn" hoặc "nghỉ", hoặc có "excuse", "late", "absent" (có dấu hay không dấu,
  kiểu Unicode nào cũng được). Bot lưu lại và trả lời đúng một lần ("Đã ghi lời xin phép…"). Lời đầu tiên của mỗi người là lời được tính; tin
  thứ hai của cùng người không được trả lời và không đổi gì. Tin ngoài ngày họp, sau giờ họp hoặc của người ngoài ban không tính.
- **Điểm danh:** BQL gõ sau khi buổi họp đã bắt đầu. Việc bản tin sáng hôm sau nhắc nhập điểm danh khi chưa có được thêm cùng các dòng mới của bản tin sáng (chưa có trong tính năng này); trạng thái “held” của buổi họp cho bản tin biết điểm danh đã được ghi.

## Theo quy định nào

- Điều 5 (5.1 họp 21h30 thứ Ba khi có triệu tập; 5.2 xin phép trước nếu không dự được hoặc đến muộn), Điều 12.5 (GV tham gia họp),
  Điều 22 (mức trừ cố định; Linglot chỉ ghi sự việc, mức trừ là quyết định của BQL, thiết kế §6.2).
- Thiết kế tính năng §3.6 (`docs/archive/2026-12-18-feature-architecture.md`).

## Lệnh

Nói tự nhiên cũng được (việc `meeting.request`, chỉ BQL và admin): "Vinh ơi triệu tập họp chuyên môn thứ 3 nhé" được
đọc lại thành lệnh đúng, người hỏi trả lời "đúng", rồi vẫn chờ BQL duyệt như lệnh gõ.

Không phân biệt hoa thường, có dấu hay không dấu. Cả ba chỉ BQL và quản trị viên dùng được. Không lệnh nào chạy khi bot chỉ đoán:
gõ sai thì bot đưa mẫu gõ đúng.

| Việc | Tiếng Việt | Tiếng Anh |
|---|---|---|
| Triệu tập họp (lần họp tới) | "triệu tập họp thứ 3" | "call the Tuesday meeting" |
| Hủy buổi họp sắp tới | "hủy họp" | "cancel the meeting" |
| Ghi ai vắng, ai muộn | "họp: vắng Lan, Minh; muộn Hạnh" | "meeting: absent Lan, Minh; late Hanh" |
| Ghi mọi người đều có mặt | "họp: đủ" | "meeting: all present" |

- **Triệu tập:** buổi họp là ngày họp kế tiếp (cài đặt `weekday`, mặc định thứ 3) mà giờ họp còn ở phía trước; triệu tập sau 21:30 thứ 3 thì là
  thứ 3 tuần sau. Chỉ gõ được thứ trùng với cài đặt (gõ "thứ 4" thì bot trả lời họp ở thứ 3 và chỉ cách đổi cài đặt `meetings.weekday`).
  Bot đưa bản xem trước là chính thông báo sẽ đăng (mã #A); trả lời "ok" thì thông báo được đăng vào nhóm giáo viên, "không" thì hủy. Buổi đã
  triệu tập rồi thì gõ lại không đăng thông báo thứ hai.
- **Hủy:** hủy buổi họp đã triệu tập chưa bắt đầu. Linglot ngừng nhắc và ngừng lập danh sách xin phép. Linglot **không** báo hủy vào nhóm
  giáo viên (thông báo cũ vẫn ở đó): bạn nhắn vào nhóm nếu cần; câu trả lời của bot nói rõ điều này.
- **Điểm danh:** áp dụng cho buổi họp gần nhất đã bắt đầu. Tên được tìm trong thành viên nhóm giáo viên ("cô", "thầy", "Ms" ở đầu tên
  không tính; tên không dấu được nhận khi chỉ có một người). Chưa chắc ai thì bot liệt kê những tên gần giống; một người vừa vắng vừa muộn
  bị từ chối; chữ không có "vắng" hay "muộn" bị từ chối kèm mẫu. Bản xem trước ghi từng người và điều khoản sẽ ghi, rồi chờ BQL duyệt (#A).
  Mỗi buổi chỉ được ghi điểm danh một lần: gõ lần hai bot nói đã ghi rồi; cần sửa thì nhờ Tri.
- **Điều khoản ghi cho từng người** (đúng chữ của Điều 22):
  - vắng, có xin phép: “Điều 22: Vắng họp”;
  - vắng, không xin phép: “Điều 22: Vắng họp chuyên môn 21h30 thứ Ba không có lý do chính đáng”;
  - đến muộn: “Điều 22: Đến họp muộn”.
  Sự việc có tên người, ngày họp và lời xin phép (nếu có). Không có số tiền.

## Tin nhắn mẫu

Mẫu nằm trong `packs/linglot/templates/meetings/vi/` và `.../en/` (tiếng Anh dùng cùng biến). Mọi tin gửi cho nhân viên và nhóm điều hành đi
song ngữ (`language.staff`, `language.control`). Tên lớp, tên người trong ví dụ là bịa.

- Thông báo họp (`meeting-notice`, vào nhóm giáo viên):
  ```
  Thông báo họp chuyên môn thứ 3 22/12 lúc 21:30. GV và TA cùng tham gia nhé (Điều 5). Ai không tham gia được hoặc đến muộn thì nhắn xin phép trước 21:30, nhắn riêng cho Linglot hoặc cho ban quản lý.
  ```
  ```
  Meeting notice: the staff meeting is on Tuesday 22/12 at 21:30. Teachers and TAs please attend (Article 5). If you cannot attend or will be late, ask permission before 21:30 by messaging Linglot or the management.
  ```
- Nhắc họp (`meeting-reminder`): "Nhắc: còn khoảng 60 phút nữa là họp chuyên môn (21:30 tối nay, 22/12). Ai không tham gia được hoặc sẽ đến muộn mà chưa xin phép thì nhắn xin phép ngay nhé." / "Reminder: the staff meeting starts in about 60 minutes (21:30 tonight, 22/12). If you cannot attend or will be late and have not asked permission yet, please do so now." Lần 2 ghi 10 phút.
- Trả lời lời xin phép (`meeting-excuse-ack`, nhắn riêng): "Đã ghi lời xin phép (vắng) của bạn cho buổi họp chuyên môn 22/12 lúc 21:30. Bạn không cần nhắn lại." / "Your request for permission (absent) for the staff meeting on 22/12 at 21:30 is noted. You do not need to write again."
- Danh sách lúc 21:25 (`meeting-excuses`, vào nhóm điều hành): "Họp chuyên môn 21:30 tối nay (22/12): các bạn đã xin phép: - Cô Lan (vắng): Em xin phép vắng họp vì con ốm" hoặc "…: Không ai xin phép." / "Staff meeting 21:30 tonight (22/12): these people asked for permission: …" or "No one asked for permission."
- Bản xem trước điểm danh (`meeting-attendance`): "Điểm danh họp chuyên môn 22/12: - Cô Lan: vắng (có xin phép) → “Điều 22: Vắng họp” … Trả lời "ok" kèm mã dưới đây để ghi nhận (Linglot chỉ ghi sự việc, mức trừ do ban quản lý quyết định), hoặc "không" để hủy."

## Duyệt

- `meeting.call`: BQL duyệt bản xem trước thông báo một lần (mã #A, trong nhóm điều hành, mọi chế độ trừ nháp); gõ lệnh chỉ hỏi một lần.
- `meeting.attendance`: BQL duyệt bảng điểm danh (mã #A) trước khi ghi.
- `meeting.cancel`: ở chế độ "cần duyệt" BQL được hỏi, ở "tự động" hủy ngay; trả lời "ok" lần hai không làm gì thêm.
- Hai lần nhắc (`meeting.remind`, bot tự mở): ở chế độ "cần duyệt" BQL được hỏi trước mỗi tin nhắc; ở "tự động" không hỏi. Danh sách lúc 21:25
  vào nhóm điều hành nên không cần duyệt.

## Chế độ

Bắt đầu ở "nháp" (shadow).

- **Nháp:** lệnh triệu tập không hỏi duyệt; thông báo, hai lần nhắc và danh sách lúc 21:25 chỉ là bản nháp (xem ở Bảng điều khiển), không gửi vào nhóm nào. Buổi
  họp được ghi ở trạng thái "nháp", và khi tính năng được bật lên chế độ thật, buổi họp nháp đó không được nhắc thật (BQL triệu tập lại).
  Điểm danh chỉ cho xem bản xem trước, không ghi gì. Lời xin phép vẫn được ghi và trả lời bằng bản nháp.
- **Cần duyệt:** như mô tả trong "Duyệt"; mỗi tin nhắc cũng được hỏi.
- **Tự động:** sau khi duyệt thông báo, hai lần nhắc đi đúng giờ không hỏi.
- **Tắt:** không làm gì.

## Có thể sai ở đâu

- **Chưa có nhóm giáo viên (hoặc có hơn một):** bot không đăng gì và trả lời rằng chưa thấy nhóm giáo viên: kiểm tra tài khoản Linglot còn ở trong nhóm tên “GV LINGLOT ONLINE” (hoặc đổi cài đặt `group-registry.names.staff`). Nếu nhóm
  biến mất sau khi đã triệu tập, mỗi buổi họp có một cảnh báo (không ở chế độ nháp) và các nhắc bị ghi "thất bại".
- **Bot tắt qua giờ đóng** (từ trước 20:30 đến sau 21:30): các việc bị bỏ, không đăng muộn, ghi "bỏ qua".
- **Xin phép sai chỗ:** tin xin phép trong nhóm (không phải nhắn riêng) không được ghi; chỉ tin nhắn riêng trong ngày họp. Từ khóa "late"/"absent" cũng có thể
  trùng một tin không phải xin phép; khi đó bot ghi một lời xin phép thừa và BQL thấy ở danh sách 21:25.
- **Hủy sau khi đã đăng thông báo:** Linglot không báo hủy vào nhóm giáo viên.
- **Điểm danh đã ghi:** không sửa được bằng lệnh; nhờ Tri.
- **Không ai nhập điểm danh:** không có sự việc nào được ghi; bản tin sáng hôm sau sẽ nhắc khi các dòng mới của bản tin sáng được thêm.

## Tắt

Đặt chế độ của "meetings" về "tắt" ở mục Tính năng của Bảng điều khiển. Các buổi họp và sự việc đã ghi vẫn giữ.

## Cài đặt

Phạm vi `meetings` (mặc định trong `packs/linglot/config/defaults.yaml`):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `weekday` | 2 (thứ 3) | Thứ họp (1 = thứ 2 … 7 = Chủ nhật), Điều 5 |
| `at` | 21:30 | Giờ họp; sau giờ này không nhắc và không nhận lời xin phép |
| `reminders` | 20:30, 21:20 | Giờ hai lần nhắc vào nhóm giáo viên |
| `excusesAt` | 21:25 | Giờ báo danh sách xin phép vào nhóm điều hành |

`weekday`, `at` và `excusesAt` có nhãn tiếng Việt và tiếng Anh và sửa được ở Bảng điều khiển, mục Cài đặt, phần "Sửa cài đặt"; `reminders` đổi bằng
Tri.
