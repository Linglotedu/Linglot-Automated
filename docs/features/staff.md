# Nhân viên và chuyên môn / Staff and heads of level (staff)

## Mục đích

Bot biết ai làm gì để hỏi đúng người: ai là chuyên môn của mỗi trình độ hoặc mỗi lớp, ai là nhân viên, và mỗi người làm
việc giờ nào. Các tính năng khác dùng việc này để chọn người nhận (câu hỏi về bài tập tới TA rồi GV; câu hỏi về giảng
dạy và tiến độ tới GV rồi chuyên môn, chưa có chuyên môn thì tới BQL; học phí, khiếu nại, quy định tới BQL). Mỗi sáng
bot còn ghi lại nhân viên nào chưa nhận được tin nhắn riêng của bot (thường vì chưa kết bạn với tài khoản Linglot), để
tin buổi sáng nhắc BQL.

GV và TA của từng lớp được đặt bằng lệnh của tính năng "Lịch học các lớp" ("lớp B2.2 GV là cô Lan"), không ở đây.

## Ai dùng

- Ban quản lý (BQL) và quản trị viên gõ lệnh trong nhóm điều hành, nhóm thử nghiệm hoặc nhắn riêng cho bot.
- Người khác gõ các lệnh đổi này nhận một câu từ chối lịch sự, nói ai làm được.
- Mọi thay đổi đều cần BQL duyệt (mã #A) trong nhóm điều hành, ở chế độ "cần duyệt" và "tự động".

## Khi nào chạy

- Khi có người gõ một lệnh (xem "Lệnh").
- Mỗi sáng lúc 08:00 (cài đặt `reachabilityAt`): bot xem các tin nhắn riêng gửi cho nhân viên (người có vai trò GV,
  TA, BQL, quản trị, nhân viên hay chuyên môn) trong 7 ngày qua. Ai có tin không gửi được (Zalo từ chối, hoặc tin bị bỏ
  qua) và từ đó tới giờ chưa nhận được tin nào thì được ghi là "chưa nhận được tin nhắn riêng", kèm ngày bắt đầu. Danh
  sách này thay mới mỗi sáng: người đã nhận được một tin sau đó, hay lỗi đã quá 7 ngày, thì không còn trong danh sách.
  Tin buổi sáng của nhóm điều hành sẽ đọc danh sách này ("3 GV chưa nhận được tin nhắn riêng của Linglot"). Bot tắt
  lúc 08:00 thì việc này chạy bù khi bot bật lại, trong vòng 12 giờ.
- Mỗi lần một tin nhắn riêng cho nhân viên không gửi được: bot ghi lại (chỉ dữ liệu nội bộ). Tin bị giữ lại vì chế độ
  thử nghiệm của máy (chỉ gửi vào nhóm thử) và tin "không rõ đã gửi hay chưa" không tính, vì đó không phải lỗi của
  người nhận.

## Theo quy định nào

- Thiết kế tính năng §3.2 (`docs/archive/2026-12-18-feature-architecture.md`): vai trò và chuyên môn theo lớp hoặc
  trình độ, giờ làm mặc định 08:00–21:30, kiểm tra tin nhắn riêng mỗi ngày lúc 08:00, bảng chọn người nhận.
- Chuyên môn theo trình độ hay theo lớp còn chờ cô Hà trả lời (F-3); trong lúc chờ, câu hỏi về giảng dạy của một lớp
  chưa có chuyên môn đi tới BQL.
- Không có cách hỏi Zalo ai đã kết bạn với tài khoản, nên bot dùng tin nhắn riêng không gửi được làm dấu hiệu (quyết
  định 17 của kế hoạch Giai đoạn 1).

## Lệnh

Nói tự nhiên cũng được (việc `staff.request`, chỉ BQL và admin): "Vinh ơi cho cô Hạnh làm chuyên môn B2 nhé" được đọc
lại thành lệnh đúng ("chuyên môn B2 là cô Hạnh"), người hỏi trả lời "đúng", rồi vẫn chờ BQL duyệt. "lớp B2.2 có những
ai dạy" (`staff.list`) được trả lời ngay.

Không phân biệt hoa thường, có dấu hay không dấu. Trình độ: A2, B1, B2, C1, IELTS; mã lớp như B2.2, IE9. Giờ gõ được
"8h", "21h30", "8:00", "9am", "6pm".

| Việc | Tiếng Việt | Tiếng Anh | Ai gõ |
|---|---|---|---|
| Giao chuyên môn một trình độ | "chuyên môn B2 là cô Hạnh" | "head of B2 is Ms Hanh" | BQL, admin |
| Giao chuyên môn một lớp | "chuyên môn lớp B2.2 là cô Hạnh" | "head of class B2.2 is Ms Hanh" | BQL, admin |
| Bỏ chuyên môn | "bỏ chuyên môn B2 cô Hạnh" (hoặc "bỏ chuyên môn B2" khi chỉ có một người) | "remove head of B2 Ms Hanh" | BQL, admin |
| Thêm vai trò nhân viên | "thêm nhân viên cô Lan" | "add staff Ms Lan" | BQL, admin |
| Bỏ vai trò nhân viên | "bỏ nhân viên cô Lan" | "remove staff Ms Lan" | BQL, admin |
| Giờ làm | "giờ làm cô Lan 8h-21h" | "working hours of Ms Lan 8:00-21:00" | BQL, admin |
| Danh sách nhân viên | "danh sách nhân viên" hoặc "danh sách nhân viên lớp B2.2" | "staff list" hoặc "staff list class B2.2" | BQL, admin |

- **Tên người.** Vinh tìm tên trong thành viên nhóm giáo viên và nhóm điều hành; trong nhóm của một lớp chỉ tính người
  đã có vai trò nhân viên (GV, TA, chuyên môn, nhân viên, BQL). Phụ huynh hay học viên đổi tên giống giáo viên không bao
  giờ được chọn. Chữ "cô", "thầy", "anh", "chị", "Ms", "Mr" ở đầu tên không tính. Hai người có tên đọc giống nhau (bỏ
  dấu): Vinh không chọn, liệt kê cả hai. Bản xem trước ghi tên, 4 ký tự cuối mã Zalo và nhóm tìm thấy người đó, để người
  duyệt biết đúng tài khoản. Chưa chắc thì Vinh liệt kê những tên gần giống và nhờ gõ lại đúng tên trong nhóm. Cách tìm
  này dùng chung với GV, TA của lớp (classes-timetable).
- **Chuyên môn của một lớp** được chọn theo thứ tự: chuyên môn riêng của lớp, rồi chuyên môn của trình độ lớp đó, rồi
  chuyên môn chung (mọi lớp); không có ai thì BQL.
- **Gõ sai.** "Danh sách nhân viên" chạy luôn khi bot đoán chắc (chỉ để xem, ví dụ "danh sachs nhaan vieen" gõ khi tắt
  bộ gõ); gõ nhầm chữ ngắn ("nhan vein") thì bot hỏi "Ý cô là “Danh sách nhân viên”?" và chạy khi trả lời "đúng". Các
  lệnh đổi không bao giờ chạy khi đoán: bot chỉ nhắc cách gõ đúng.
- Trình độ hay mã lớp không đúng, người chưa giữ vai trò cần bỏ, người đã giữ vai trò cần giao, giờ kết thúc trước giờ
  bắt đầu: bot nói rõ và chỉ cách làm tiếp, không xin duyệt.

## Tin nhắn mẫu

Mẫu nằm trong `packs/linglot/templates/staff/vi/` và `.../en/`. Tin vào nhóm điều hành theo cài đặt
`language.control` (mặc định tiếng Việt, một dòng trống, rồi tiếng Anh). Ví dụ (tên bịa):

- Bản xem trước để duyệt (`staff-preview`):
  ```
  Chuyên môn trình độ B2: Cô Hạnh
  - Câu hỏi về giảng dạy và tiến độ của trình độ B2 tới GV của lớp trước, rồi tới người này.
  Trả lời "ok" kèm mã dưới đây để áp dụng, hoặc "không" để hủy.
  ```
  ```
  Head of level B2: Cô Hạnh
  - Questions about teaching and progress in level B2 go to the class's GV first, then to this person.
  Reply "ok" with the code below to apply it, or "no" to cancel.
  ```
  Giờ làm: "Giờ làm của Cô Lan: 08:00–21:00 (trước: 08:00–21:30)" / "Working hours of Cô Lan: 08:00–21:00 (before:
  08:00–21:30)". Bỏ chuyên môn: "Bỏ chuyên môn trình độ B2: Cô Hạnh" / "Remove head of level B2: Cô Hạnh". Vai trò nhân
  viên: "Nhân viên: Cô Lan" / "Staff: Cô Lan", "Bỏ vai trò nhân viên: Cô Lan" / "Remove the staff role: Cô Lan".
- Sau khi duyệt, vào nhóm điều hành: "Đã áp dụng: Chuyên môn trình độ B2: Cô Hạnh" / "Applied: Head of level B2: Cô
  Hạnh".
- Danh sách nhân viên (`staff-list`):
  ```
  Nhân viên lớp B2.2:
  - Cô Hạnh: chuyên môn trình độ B2; giờ làm 08:00–21:30
  - Cô Lan: GV B2.2; giờ làm 13:00–21:30; chưa nhận được tin nhắn riêng của Linglot từ 21/12
  ```
  ```
  Staff of class B2.2:
  - Cô Hạnh: head of level B2; working hours 08:00–21:30
  - Cô Lan: teacher B2.2; working hours 13:00–21:30; has not received Linglot's direct messages since 21/12
  ```
  Không ghi lớp thì tiêu đề là "Nhân viên của Linglot:" / "Linglot staff:" và có mọi người giữ vai trò BQL, quản trị,
  nhân viên, chuyên môn, GV, TA. Người không có trong nhóm giáo viên hay nhóm điều hành hiện bằng mã Zalo.
- Ở chế độ thử: cùng bản xem trước, mở đầu "(Chế độ thử)" / "(Trial mode)" và cuối "Chưa thay đổi gì: tính năng nhân
  viên đang ở chế độ thử." / "Nothing changed: the staff feature is in trial mode."
- Từ chối: "Việc giao chuyên môn, vai trò nhân viên hay giờ làm chỉ ban quản lý làm được. …" / "Only the management can
  assign a head of level, the staff role or working hours. …".

## Duyệt

Mỗi thay đổi mở một mã #A trong nhóm điều hành; BQL trả lời "#A1 ok" để áp dụng hoặc "#A1 không" để hủy. Mã hết hạn
theo cài đặt `commands.approvalHours` (mặc định 24 giờ). Trả lời "ok" hai lần chỉ áp dụng một lần. Thay đổi nào cũng
hoàn tác được bằng lệnh ngược lại ("bỏ chuyên môn …", "bỏ nhân viên …", giờ làm mới).

## Chế độ

- **Nháp (shadow, mặc định):** trả lời bản xem trước với "(Chế độ thử)", không xin duyệt, không đổi gì. Việc ghi tin
  nhắn riêng không gửi được và kiểm tra lúc 08:00 vẫn chạy (chỉ là dữ liệu nội bộ).
- **Cần duyệt (confirm) và Tự động (auto):** như nhau: mọi thay đổi chờ BQL duyệt rồi mới áp dụng.
- Tính năng này không gửi gì ra ngoài nhóm điều hành, nên bật sớm cùng "Lịch học các lớp".

## Có thể sai ở đâu

- **Không tìm thấy người theo tên:** người đó phải ở trong nhóm giáo viên hoặc nhóm điều hành (hoặc nhóm chính của lớp,
  với chuyên môn một lớp).
- **Nhân viên chưa kết bạn với tài khoản Linglot:** Zalo từ chối tin nhắn riêng; bot ghi lại và sáng hôm sau người đó
  có trong danh sách "chưa nhận được tin nhắn riêng". Bot không có cách biết trước khi chưa gửi tin nào cho người đó.
- **Một người vừa mất vai trò nhân viên:** không còn trong danh sách ở lần kiểm tra sau.
- **Vai trò cũng đổi được ở Bảng điều khiển** (mục Cài đặt, "Người và vai trò"); danh sách nhân viên đọc cả hai.

## Tắt

Đặt chế độ của "staff" về "tắt" ở mục Tính năng của Bảng điều khiển. Khi tắt, bot không nhận các lệnh trên, không ghi
tin nhắn riêng không gửi được và không kiểm tra lúc 08:00; danh sách lần kiểm tra cuối giữ nguyên. Vai trò và giờ làm đã
đặt vẫn giữ, và các tính năng khác vẫn dùng chúng.

## Cài đặt

Phạm vi `staff` (mặc định trong `packs/linglot/config/defaults.yaml`):

- `reachabilityAt` "08:00": giờ kiểm tra mỗi sáng. Sửa được ở Bảng điều khiển, mục Cài đặt, "Sửa cài đặt" ("Giờ kiểm
  tra nhân viên chưa nhận được tin nhắn riêng").
- `defaultHours` 08:00–21:30: giờ làm của người chưa được đặt giờ riêng. Sửa được ở cùng chỗ ("Giờ bắt đầu làm mặc định
  của nhân viên", "Giờ kết thúc làm mặc định của nhân viên"). Giờ kết thúc không sau giờ bắt đầu thì bot dùng
  08:00–21:30.
