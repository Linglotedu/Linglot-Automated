# Kế hoạch tuần / Weekly plan (weekly-plan)

## Mục đích

Mỗi tuần bot hỏi giáo viên (GV) tuần sau có bài bổ trợ không, soạn kế hoạch tuần của lớp từ các buổi học và gửi riêng
GV duyệt. Bài bổ trợ dạy kiến thức trong nhóm chính nên không bao giờ được đăng khi GV chưa duyệt (Điều 15), ở mọi chế
độ.

Phần đã có: **hỏi bài bổ trợ, soạn kế hoạch và xin GV duyệt**. Việc đăng kế hoạch vào nhóm chính sáng Chủ nhật, sửa theo
lời GV, báo BQL khi GV không trả lời và ghi vào tab KẾ HOẠCH là phần tiếp theo (Task 10 của kế hoạch Giai đoạn 1); phần
này chỉ ghi kế hoạch là "đã duyệt" và chưa gửi gì vào nhóm chính.

## Ai dùng

- GV của lớp: nhận tin nhắn riêng hỏi bài bổ trợ, gửi bài (chữ, ảnh, tệp) cho Linglot bằng tin nhắn riêng, và duyệt
  kế hoạch bằng cách trả lời "ok".
- Trợ giảng (TA) và BQL: không phải làm gì; BQL không bị hỏi duyệt kế hoạch (Điều 15 giao việc kiểm tra cho GV).
- Không ai phải gõ lệnh: tính năng tự chạy.

## Khi nào chạy

Mốc giờ tính lùi từ thứ 2 của tuần sắp tới (tuần được lập kế hoạch): "thứ 5" là thứ 5 trước thứ 2 đó. Chỉ lớp đang hoạt
động có buổi học trong tuần sắp tới mới được hỏi. Mỗi bước chạy một lần cho mỗi lớp và mỗi tuần, kể cả khi bot khởi động
lại giữa chừng; bước đã quá giờ đóng thì bỏ, không làm muộn.

- **Thứ 5, 20:00** (`askAt`): nhắn riêng GV hỏi tuần sau lớp có bài bổ trợ không. Còn làm bù tới thứ 6 20:00.
- **Từ lúc hỏi đến thứ 7 18:00** (`draftAt`): mọi tin nhắn riêng của GV tới Linglot được lưu theo thứ tự đến: mỗi đoạn
  chữ, ảnh và tệp là một mục. "không có" / "khong co" / "none" / "no supplementary" (cả tin) nghĩa là tuần này không có
  bài bổ trợ và kết thúc việc nhận bài; nếu GV đã gửi bài trước đó thì chỉ kết thúc việc nhận bài và giữ các bài đã gửi.
  Tin chỉ là lời duyệt hay từ chối ("ok", "#A3 ok"…) không được lưu như bài. GV dạy hai lớp phải ghi tên lớp đầu tin
  ("B2.2: nội dung"); tin không ghi thì bot hỏi lớp nào (một lần mỗi tuần) và chưa lưu. Bài gửi sau 18:00 thứ 7 không
  được lưu.
- **Thứ 6, 20:00** (`askReminderAt`): nhắc GV một lần, chỉ khi chưa nhận được gì và GV chưa trả lời "không có". Còn làm bù
  tới 12 giờ sau; quá nữa thì bỏ.
- **Thứ 7, 18:00** (`draftAt`): bot soạn kế hoạch tuần và gửi riêng GV một lần xin duyệt. Còn làm bù tới Chủ nhật 09:00;
  quá nữa thì bỏ và không soạn muộn.

Lớp chưa có GV: bot không soạn kế hoạch và báo BQL một cảnh báo ghi rõ lớp nào.

## Kế hoạch được soạn thế nào

Tiêu đề (lớp, ngày của tuần, giờ học, có bài bổ trợ hay không), rồi một dòng cho mỗi ngày có việc, từ Thứ 2 đến CN. Việc
của buổi học nằm ở ngày học; hạn nộp tính theo thiết kế §2.2:

- Buổi thứ 2 đến thứ 4: K12 hạn 23:59 thứ 5, Workbook hạn 23:59 thứ 6, cùng tuần.
- Buổi thứ 5 đến Chủ nhật: cả hai hạn vào giờ hạn tối thứ 7 (`saturdayDeadline`) của tuần sau. Vì vậy kế hoạch tuần này
  có cả hạn nộp của buổi tuần trước rơi vào tuần này (ví dụ buổi Chủ nhật tuần trước nộp vào thứ 7 tuần này).
- Thứ 7: nộp Shadowing, Tóm tắt, Vở ghi; nộp bài bổ trợ (nếu có); hạn cuối bổ sung bài còn thiếu.
- Lớp có `dueOverrides` (K12 hoặc Workbook nộp vào ngày khác) thì dùng ngày đó.

Kế hoạch cũng tạo danh sách bài tập của tuần (workbook, k12, shadowing, summary, notebook, supplementary) để lưu khi đăng.
Hạn của Shadowing, Tóm tắt, Vở ghi và bài bổ trợ là giờ hạn tối thứ 7 (quy chế không nêu ngày khác; chờ cô Hà xác nhận).

## Theo quy định nào

- Điều 13.1: bài bổ trợ và kế hoạch tuần đưa lên nhóm chính sáng Chủ nhật, muộn nhất 10:00.
- Điều 15: GV kiểm tra và duyệt bài bổ trợ trước khi đăng; GV chịu trách nhiệm kiểm tra cuối cùng.
- Quy trình trợ giảng, bước 2, và thiết kế tính năng §3.3, §2.2 (`docs/design/2026-12-18-feature-architecture.md`).
- Câu hỏi mở F-1 (hạn nộp bài lớp học thứ 5 đến Chủ nhật) và F-11 (ai soạn bài bổ trợ): mặc định như thiết kế, đổi được
  theo từng lớp.

## Lệnh

Không có. Bài bổ trợ gửi bằng tin nhắn riêng cho Linglot; duyệt bằng "ok".

## Tin nhắn mẫu

Mẫu nằm trong `packs/linglot/templates/weekly-plan/vi/` và `.../en/`. Tin nhắn riêng cho GV theo `language.staff`
(tiếng Việt, một dòng trống, tiếng Anh). Ví dụ (tên lớp bịa):

- Hỏi bài bổ trợ (`plan-ask-supplementary`):
  ```
  Tuần sau (từ 28/12 đến 03/01) lớp B2.2 có bài bổ trợ không ạ? Thầy/cô gửi cho Linglot chữ, ảnh hoặc tệp bài bổ trợ trước thứ 7 18:00, hoặc trả lời "không có". Nếu thầy/cô dạy hai lớp, ghi tên lớp trước nội dung, ví dụ "B2.2: …".
  ```
  ```
  Does class B2.2 have supplementary work next week (28/12 to 03/01)? Please send Linglot the text, photos or files before Saturday 18:00, or reply "none". If you teach two classes, write the class before the content, for example "B2.2: …".
  ```
- Nhắc lại (`plan-ask-reminder`): "Linglot nhắc lại: tuần sau (từ 28/12 đến 03/01) lớp B2.2 có bài bổ trợ không ạ? …" /
  "Reminder from Linglot: does class B2.2 have supplementary work next week (28/12 to 03/01)? …".
- Hỏi lớp nào (`plan-ask-which`): "Thầy/cô đang dạy các lớp B1.7, B2.2, Linglot chưa biết tin này của lớp nào nên chưa
  lưu. …" / "You teach classes B1.7, B2.2 and Linglot cannot tell which class this message is for, so it was not saved. …".
- Xin duyệt (`plan-approval`):
  ```
  Linglot soạn kế hoạch tuần 28/12–03/01 của lớp B2.2, thầy/cô xem giúp:

  KẾ HOẠCH TUẦN LỚP B2.2 (28/12–03/01)
  Giờ học: Thứ 2 20:00–21:45
  Tuần này không có bài bổ trợ

  Thứ 2: Buổi học 12 (20:00–21:45): học bài, nhận Workbook
  Thứ 5: Nộp bài K12 buổi 12 (hạn 23:59)
  …
  Thầy/cô trả lời "ok" để duyệt. Nếu cần sửa, thầy/cô ghi chỗ cần sửa. Kế hoạch được đăng vào nhóm chính lúc Chủ nhật 08:00; thầy/cô duyệt trước Chủ nhật 10:00 (27/12), sau giờ đó Linglot không đăng nữa.
  ```
  Bản tiếng Anh dùng nhãn ngày Mon…Sun và cùng nội dung các việc.
- Bản đăng vào nhóm chính (`plan-post`): chính văn bản kế hoạch ở trên, theo `language.family` (tiếng Việt). Ở chế độ
  nháp bot chỉ lưu bản nháp.
- Sau khi duyệt: "Đã duyệt kế hoạch tuần. Linglot sẽ đăng vào nhóm chính của lớp đúng giờ." / "The weekly plan is
  approved. Linglot will post it in the class's main group on time." Sau Chủ nhật 10:00 mà GV mới trả lời "ok": "Kế
  hoạch tuần này đã quá hạn duyệt nên Linglot không đăng. …" / "The deadline to approve this week's plan has passed, so
  Linglot is not posting it. …"

## Duyệt

`plan.post` cần GV của lớp trả lời "ok" ở mọi chế độ trừ nháp; một lần duy nhất, chỉ hỏi GV (không hỏi BQL, không hỏi ở
phòng điều khiển). GV do bot tự điền từ danh sách lớp, không ai chọn được người duyệt. Lời duyệt đến sau Chủ nhật 10:00
(`deadline`) không còn tác dụng: bot không ghi "đã duyệt" và báo lại GV.

Lưu ý: yêu cầu duyệt còn hiệu lực theo cài đặt chung `commands.approvalHours` (24 giờ), không đóng đúng 10:00 Chủ nhật
(lõi chưa có hạn riêng cho từng yêu cầu). Phần hạn 10:00 do chính tính năng kiểm tra khi GV trả lời, và việc đăng (phần
tiếp theo) kiểm tra lại đồng hồ trước khi gửi.

## Chế độ

- **Nháp (shadow, mặc định):** GV không bị hỏi duyệt; bot chỉ lưu bản nháp tin xin duyệt (gửi GV), bản nháp kế hoạch và
  các bài bổ trợ (gửi nhóm chính, mỗi ảnh hay tệp là một dòng "[Ảnh bổ trợ 1]"). Tuần ở trạng thái "đang soạn". Bot vẫn
  lưu bài GV gửi để so với thực tế.
- **Cần duyệt (confirm):** GV được hỏi duyệt; "ok" thì tuần ở trạng thái "đã duyệt", kế hoạch và bài bổ trợ được lưu.
- **Tự động (auto): không có.** `maxMode` là "cần duyệt" (Điều 15): tính năng này không bao giờ chạy cao hơn.
- **Tắt:** không làm gì.

## Có thể sai ở đâu

- **Lớp chưa có GV:** không hỏi, không soạn; một cảnh báo (trừ ở chế độ nháp) nêu tên lớp.
- **GV không trả lời hỏi bài:** thứ 6 có nhắc; thứ 7 kế hoạch vẫn được soạn, ghi "Tuần này không có bài bổ trợ", GV có
  thể sửa khi duyệt.
- **Bot tắt qua mốc:** bước đó bị bỏ, không làm muộn (bot tắt cả tối thứ 7 đến sau 09:00 Chủ nhật thì không có kế hoạch
  nào để duyệt).
- **Tin nhắn riêng của GV không phải bài bổ trợ** (một câu hỏi, một lệnh) trong khoảng thời gian nhận bài vẫn bị lưu như
  chữ của bài; GV thấy số mục trong tin xin duyệt. Lõi còn trả lời tin riêng không khớp lệnh nào bằng lời giới thiệu của
  Linglot (không sửa được trong phạm vi tính năng).
- **Ảnh và tệp** chỉ lưu mã tham chiếu của Zalo; việc gửi lại vào nhóm chính làm ở phần đăng.
- **Lớp có hai nhóm chính hoặc không có nhóm chính:** bản nháp ở chế độ nháp không gửi vào nhóm nào.

## Tắt

Đặt chế độ của "weekly-plan" về "tắt" ở mục Tính năng của Bảng điều khiển. Khi tắt, bot không hỏi, không lưu bài, không
soạn kế hoạch; những gì đã lưu vẫn giữ.

## Cài đặt

Phạm vi `weekly-plan` (mặc định trong `packs/linglot/config/defaults.yaml`; mỗi giá trị đặt riêng được cho từng lớp).
Mỗi mốc là `{ weekday, at }` (1 = thứ 2 … 7 = Chủ nhật; giờ Việt Nam), tính lùi từ thứ 2 của tuần được lập kế hoạch:

- `askAt` thứ 5 20:00: hỏi GV về bài bổ trợ.
- `askReminderAt` thứ 6 20:00: nhắc lại.
- `draftAt` thứ 7 18:00: soạn kế hoạch gửi GV duyệt; cũng là lúc ngừng nhận bài.
- `postAt` Chủ nhật 08:00, `gvReminderAt` Chủ nhật 09:00, `bqlDecisionAt` Chủ nhật 09:30: dùng ở phần đăng (chưa chạy);
  `gvReminderAt` cũng là mốc đóng việc soạn kế hoạch.
- `deadline` Chủ nhật 10:00: sau giờ này không đăng và lời duyệt không còn tác dụng.
- `saturdayDeadline` "23:59": giờ hạn tối thứ 7.
- `dueOverrides` (không bắt buộc): `{ k12: <thứ>, workbook: <thứ> }` cho lớp nộp bài vào ngày khác.

Các giá trị có nhãn hiện ở Bảng điều khiển, mục Cài đặt, "Sửa cài đặt".
