# Phòng điều khiển (control-room)

## Mục đích

Cho ban quản lý hỏi bot đang chạy thế nào, bot đã gửi gì hôm nay, nhờ bot gửi một thông báo tới nhiều nhóm (có xem trước và duyệt), và mỗi sáng nhận một tin tóm tắt.

## Ai dùng

Ban quản lý (BQL) và quản trị viên (Tri). Người khác gõ các lệnh này sẽ được trả lời lịch sự là việc này chỉ ban quản lý làm được; bot không nhắc lại điều họ đã gõ.

**Nơi dùng.** Nhóm điều hành, nhóm thử nghiệm, hoặc nhắn riêng cho bot (người có vai trò). Hai nhóm này được chọn bằng mã nhóm trên trang quản trị (trang quản trị gọi nhóm điều hành là "nhóm điều khiển").

**Vai trò.** Ở trong nhóm điều hành không tự cho ai vai trò BQL, kể cả lần đầu: chủ trung tâm đánh dấu ban quản lý trên trang quản trị (mục Cài đặt, phần "Người và vai trò"), nơi cũng liệt kê và cho bỏ quyền của người BQL không còn ở nhóm. Nhờ vậy chọn nhầm nhóm điều hành không cho ai quyền gì. Ai vào nhóm sau lần đầu bot nhận ra nhóm (theo mã nhóm, không theo tên) được nêu tên trong tin buổi sáng. Các mã Zalo trong `admins:` của tệp cấu hình máy là quản trị viên.

**Quản trị viên từ tệp cấu hình.** Mã bị xóa khỏi `admins:` sẽ mất vai trò admin mà tệp đã cấp; vai trò admin cấp ở trang quản trị thì giữ nguyên. Hai trường hợp đặc biệt: người vốn đã là admin (cấp ở trang quản trị) rồi mới được ghi vào tệp thì bot không ghi nhận là "do tệp cấp", nên sau này xóa khỏi tệp vẫn còn admin; người được tệp cấp rồi bị thu hồi ở trang quản trị nhưng vẫn còn trong tệp thì sẽ được cấp lại ở lần bot khởi động sau.

## Khi nào chạy

- Khi có người gõ một lệnh ở nơi dùng (xem trên).
- Tin buổi sáng: 07:30 mỗi ngày (cài đặt `digestAt`), một tin vào nhóm điều hành.
- Mỗi phút: theo dõi tiến độ các đợt gửi và nhả các tin đang giữ tới sáng.
- Mỗi 10 phút: cấp vai trò BQL lần đầu (chỉ một lần, xem "Vai trò ban đầu").

## Theo quy định nào

Chưa dựa vào điều khoản nào trong quy chế (`source: []`). Cách gửi thông báo theo quy tắc của Tri trong thiết kế: gửi lần lượt từng nhóm với khoảng nghỉ ngẫu nhiên, hơn 5 nhóm phải có ban quản lý xác nhận. Giai đoạn 0 chỉ gửi vào nhóm thử nghiệm (quyết định M24 của kế hoạch giai đoạn 0).

## Lệnh

Không phân biệt hoa thường, dấu:

- "Trạng thái" hoặc "Tình hình bot": bot chạy bình thường không, Zalo đã kết nối chưa, bao nhiêu tin đang chờ gửi, hôm nay đã gửi bao nhiêu; thêm các mã #A đang chờ duyệt, tin gửi hàng loạt đang giữ tới sáng (số nhóm, giờ gửi), đợt gửi hàng loạt đang chạy (đã tới bao nhiêu nhóm) và việc đang dừng gửi, nếu có.
- "Bot đã gửi gì hôm nay" hoặc "Đã gửi gì hôm nay lớp B1.7": số tin đã gửi (chia theo tính năng, hoặc theo từng nhóm của lớp). Không hiện nội dung tin.
- "Chi phí AI tháng này" ("AI spending this month", từ 20/12/2026, lệnh `ai.spend`): tiền dùng AI tháng này so với mức tối đa của tháng (`ai.monthlyUsd`), tiền dùng hôm nay, và của từng tính năng (nhiều nhất trước). Chỉ đọc sổ chi phí AI, không gọi AI. Chấm bài có phần riêng trong tháng (`ai.featureMonthlyUsd`, mặc định 20 trong 30 USD): dùng hết phần đó thì chấm bài dừng, các việc khác vẫn chạy; tới 80% phần đó có một báo động riêng.
- "Gửi các nhóm B1.7, B2.2: <nội dung>", "Gửi các nhóm tất cả nhóm chính: <nội dung>" hoặc "Gửi các nhóm thử nghiệm: <nội dung>".
- "Hủy tin giữ": bỏ các tin đã duyệt nhưng đang giữ tới sáng; bot nói đã hủy bao nhiêu tin.
- "Vinh bắt đầu đi" ("Vinh start", `vinh.start`, chỉ ban quản lý): cho Vinh chạy thật. Vinh hỏi lại một lần, nêu các tính năng sẽ chạy và số nhóm chính, nhóm giáo viên, nhóm riêng; "ừ" là mọi tính năng chuyển sang tự động cùng lúc (trừ báo cáo tháng; tính năng ai đã tắt thì để yên). "Vinh bắt đầu với lớp B1.9 trước" chỉ mở lớp được nêu (`outbox.classes`), các lớp khác vẫn nháp. Trang Tính năng có nút **Bắt đầu** làm đúng việc này.
- "Vinh tạm nghỉ" ("Vinh pause", `vinh.pause`): mọi tính năng về nháp, bỏ tin tự động đang chờ.
- "Hủy yêu cầu #A1" ("cancel request #A1"): bỏ một yêu cầu đang chờ duyệt; mã không dùng lại.
- "Dừng gửi" ("Stop sending"): dừng khẩn cấp, không cần duyệt. Bot hủy mọi đợt gửi hàng loạt đang chạy (báo mỗi đợt đã tới bao nhiêu nhóm) và giữ mọi tin khác trong hàng đợi; chỉ tin vào nhóm điều hành và tin nhắn riêng cho nhân viên vẫn đi (cài đặt `outbox.paused`). Tin gửi hàng loạt đang giữ tới sáng bị bỏ và được liệt kê trong câu trả lời, nên "Tiếp tục gửi" không bao giờ gửi lại chúng. Lệnh "Gửi các nhóm" bị từ chối. "Trạng thái" có dòng "Đang dừng gửi". Lệnh có tác dụng ở mọi chế độ trừ "tắt" (kể cả chế độ thử, vì tính năng khác có thể đang gửi) và luôn trả lời thành tiếng.
- "Tiếp tục gửi" ("Resume sending"): xin ban quản lý duyệt (#A), duyệt xong thì bot gửi lại và các tin đang giữ đi tiếp. Khi bot không dừng gửi, bot nói vậy và không xin duyệt. Khi Phòng điều khiển ở chế độ thử, bot không xin duyệt được nên hướng dẫn chuyển sang "Tự động" trên Bảng điều khiển rồi gõ lại.
- "Hướng dẫn", "Giúp", "Help", hoặc "hướng dẫn <việc>" / "help <task>" (từ 19/12/2026): hướng dẫn dựng từ danh sách thao tác (lõi `guide.ts`), chỉ gồm việc người hỏi làm được ở chỗ đó; mọi nhân viên hỏi được. Hỏi tự nhiên ("Vinh ơi em làm được gì?", "làm sao để gửi thông báo cho cả lớp?") thì AI chọn lệnh này kèm chủ đề. Nơi ra lệnh và cách cư xử theo bảng quyền: [cách Vinh cư xử](../design/2026-12-19-vinh-conduct.md).

**Người không có quyền.** Gõ một trong các lệnh ở nhóm điều hành hoặc nhóm thử nghiệm sẽ nhận đúng một câu từ chối lịch sự (không nhắc lại điều đã gõ, không trích dẫn tin). "Giúp" hay "Linglot, bạn làm được gì" từ người bình thường nhận phần hướng dẫn chung của bot.

**Người không có vai trò.** Một câu chat thường (không gọi bot) của người không có vai trò nào thì bot không phản hồi, kể cả khi trùng với một lệnh; câu từ chối chỉ gửi khi người đó gọi bot (gắn thẻ, "Linglot, ...") hoặc đã có một vai trò nào đó.

## Hai thứ tiếng và lệnh gõ sai

Mọi lệnh có cách gõ tiếng Anh: "Status"/"Bot status", "What was sent today" (thêm "class B1.7"), "Send to groups B1.7, B2.2: <nội dung>" (đích: mã lớp, "all main groups", "test group"), "Cancel held", "Help". Trả lời người gõ bằng thứ tiếng họ viết; tin tự động theo cài đặt `language.control` (mặc định chỉ tiếng Việt); mẫu tin nằm ở `templates/control-room/vi/` và `templates/control-room/en/`. Gõ sai một chút (thiếu dấu, sót Telex/VNI, sai một chữ, đảo hai từ) chỉ được hiểu khi tin gọi bot; tin không gọi bot phải đúng lệnh. Khi gọi bot: "Trạng thái", "Đã gửi gì", "Hướng dẫn" chạy luôn khi gõ gần đúng; các câu khác thành một lượt trò chuyện. Nội dung thông báo luôn được gửi đúng như người gõ.

Viết tự nhiên (lõi `conversation/`): tin gọi Vinh mà không phải lệnh gõ đúng thì Vinh trò chuyện, tự dùng các thao tác trên làm công cụ (mô tả ở `description`). Thao tác `readOnly` chạy ngay rồi Vinh kể lại bằng lời của mình; "Gửi các nhóm", "Hủy tin giữ", "Dừng gửi", "Tiếp tục gửi" luôn được hỏi lại với đúng nơi nhận và nguyên văn lời gửi, chỉ chạy khi chính người đó đồng ý ("ừ", "ok", "gửi đi"…).

Người ngoài nhắn riêng (chưa có vai trò nào): Vinh trả lời lễ phép, nói mình là trợ lý tự động, không nói gì về lớp hay học viên. Hỏi việc thật thì thao tác `outsider.passOn` đưa lời họ (một dòng, ghi "người lạ, chưa xác minh", nhiều nhất 3 tin một ngày mỗi người) vào nhóm điều hành, rồi Vinh mới nói là đã chuyển lời. Mặc định đang tắt: `conversation.outsiderPerHour` là 0 nên người lạ không được trả lời; đặt 5 câu một giờ khi muốn bật.

## Tin nhắn mẫu

Mẫu nằm trong `packs/linglot/templates/control-room/vi/`. Ví dụ (tên lớp, tên người là tên bịa):

- Trả lời "Trạng thái":
  ```
  Máy chạy bình thường (phiên bản 2026.12.20-57).
  Zalo: đã kết nối (Linglot).
  Hàng đợi: 0 tin chờ gửi, 3 tin nháp.
  Hôm nay đã gửi 5 tin.
  Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm.
  ```
- Trả lời "Đã gửi gì hôm nay": "Hôm nay (21/12) em đã gửi 14 tin:" rồi từng dòng "- trả lời lệnh: 9 tin", "- xin duyệt: 5 tin".
- Bản xem trước khi gửi thông báo:
  ```
  Xem trước tin gửi tới 2 nhóm:
  - B1.7 NHÓM CHÍNH
  - B2.2 NHÓM CHÍNH
  Nội dung:
  Mai cả lớp nghỉ học.

  Trả lời "ok" kèm mã dưới đây để gửi, hoặc "không" để hủy.
  #A1
  ```
- Tiến độ: "Đã xử lý 2/4 nhóm, đang gửi tiếp." và "Gửi xong: 3/4 nhóm đã nhận tin. 1 nhóm chưa nhận (bị bỏ qua hoặc lỗi)."
- Giữ tới sáng: "Bây giờ không kịp gửi xong trước 23:30 nên em giữ tin đã duyệt, sẽ bắt đầu gửi lúc 06:00. Gõ "hủy tin giữ" nếu không muốn gửi nữa."
- Từ chối người không có quyền: "Việc này chỉ ban quản lý làm được. Bạn nhờ một anh chị trong ban quản lý giúp nhé."

**Tin buổi sáng** (07:30, một tin vào nhóm điều hành): tình trạng bot, số tin hôm qua đã gửi, số tin nháp theo tính năng, số nhóm chưa có người xác nhận, các cảnh báo mức thông tin và lưu ý từ lần trước (cảnh báo nghiêm trọng trong một ngày qua đứng đầu, ghi "Nghiêm trọng:"), thành viên mới trong phòng điều khiển. Dù có 30 tin nháp vẫn chỉ một tin.

Từ Giai đoạn 1 tin còn thêm các mục sau, mục nào trống thì không hiện, mỗi mục gom theo lớp (tối đa 8 dòng, thừa thì ghi "… và N dòng khác"), tiếng Việt rồi tiếng Anh:

- **Hôm nay**: các buổi học hôm nay, giờ học và tên GV ("B2.2: 20:00 (GV Cô Lan)").
- **Kế hoạch chờ duyệt**: kế hoạch tuần đã soạn mà GV chưa duyệt.
- **Hôm qua có việc làm muộn**: các việc làm muộn của hôm qua (link phòng học, báo cáo buổi học, kế hoạch tuần) chỉ nêu sự việc, kèm điều khoản, không có số tiền. Việc ghi nhận khi tính năng còn ở chế độ thử có thêm "(nháp)".
- **Việc bị bỏ qua khi máy tắt**: các bước đã quá giờ lúc bot đang tắt nên bot không làm muộn (ví dụ nhắc hạn nộp bài thứ Bảy). Tìm lại tới 3 ngày và mỗi bước chỉ báo một lần.
- **Bảng tính**: bản nháp ghi bảng tính của hôm qua và các lần ghi chờ hơn 1 giờ chưa được.
- **Chưa nhắn riêng được**: nhân viên mà bot chưa nhắn riêng được (xem tính năng `staff`).
- **Lớp chưa có nhóm giáo viên được xác nhận**: tin cho các lớp này đang đi riêng tới giáo viên chính.
- **Tin phụ huynh chờ quá lâu hôm qua**: theo lớp và GV, số tin hỏi của gia đình mà hôm qua không ai trả lời kịp nên Vinh đã chuyển cho thầy cô (xem tính năng `handoff`). Chỉ là số, không nhận xét.
- **Bài nộp muộn hôm qua**: theo lớp, mỗi bài nộp muộn nhận được hôm qua (tên học viên, loại bài, giờ nhận) kèm lý do gia đình đã báo trong 3 ngày trước đó (lời của gia đình, cắt ngắn), hoặc "chưa có lý do". Để GV quyết định có tính đúng hạn không (`submission.mark`); Vinh không tự quyết (xem tính năng `class-insight`). English: "Late homework received yesterday".

Cảnh báo và thành viên mới chỉ được tính là "đã báo" khi tin buổi sáng thật sự được xếp để gửi. Nếu việc gửi tin chạy lại lần hai trong cùng ngày (ví dụ sau khi khởi động lại) thì tin trùng bị bỏ và những cảnh báo mới chưa báo vẫn để cho sáng hôm sau.

Giờ trong các tin của phòng điều khiển lấy từ cài đặt của máy này: lời hướng dẫn ("Mỗi sáng 07:30…") theo `control-room.digestAt`, còn bản xem trước và thông báo "giữ tới sáng" ("trước 21:30", "lúc 07:00") theo giờ im lặng `outbox.quietStart` và `outbox.quietEnd`. Các giờ 07:30, 21:30 và 07:00 trong ví dụ ở trên là giá trị mặc định.

## Duyệt

**Gửi thông báo.** Bot tìm nhóm chính của các lớp, rồi gửi vào nhóm điều hành bản xem trước (danh sách nhóm, nội dung, mã #A). Ban quản lý trả lời "ok" kèm mã (hoặc 👍) thì bot mới gửi; "không" thì hủy. Trong nhóm phải ghi mã ("#A1 ok"), trả lời trích dẫn bản xem trước, hoặc thả 👍 vào bản xem trước; chữ "ok" trống không chỉ được hiểu trong tin nhắn riêng khi đang có đúng một việc chờ duyệt. Chỉ các chữ "ok", "oke", "okay", "đồng ý", "duyệt", "chuẩn", 👍 là duyệt; "ok, nhưng đổi..." không phải là duyệt. Nội dung không đổi được sau khi đã xem trước: muốn đổi thì gõ lệnh mới. Mỗi nhóm cách nhau một khoảng ngẫu nhiên (cài đặt chung của hàng đợi, hiện 15 đến 40 giây). Bot báo tiến độ khi xong nửa chừng và khi xong hẳn (tối đa hai tin). Gửi hơn 5 nhóm thì lần duyệt này chính là sự xác nhận của ban quản lý. Nếu không kịp gửi xong trước 21:30, bản xem trước có ghi chú.

**Nơi gửi.** Cài đặt `broadcastTargets` mặc định là `main-groups`. Đặt thành `test-only` thì bản xem trước vẫn hiện đủ các nhóm, nhưng khi duyệt, bot trả lời "Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm. Tin này chưa được gửi đi." và không gửi gì ngoài nhóm thử nghiệm.

**Kịp giờ.** Bản xem trước ghi chú nếu không kịp gửi xong trước 23:30. Lúc duyệt bot tính lại: nếu lúc đó không kịp nhưng sáng mai kịp, tin được giữ và bắt đầu gửi lúc 06:00, bot báo trong nhóm. Trước khi gửi bot kiểm tra lại: tính năng phải đang ở `confirm` hoặc `auto` (ở `shadow` tin bị bỏ, chỉ còn bản nháp), cài đặt vẫn cho phép các nhóm đó, người yêu cầu và người duyệt vẫn còn quyền BQL/admin. Không qua được một bước thì tin bị bỏ và bot nói lý do trong nhóm (không thử lại). Tin giữ quá 3 giờ sau giờ hẹn thì hết hạn và bị bỏ; nếu tính năng đang `off` thì tin nằm yên cho tới lúc hết hạn. Thử gửi lỗi 10 lần thì bỏ và báo cảnh báo. Sau khi khôi phục từ bản sao lưu, tin giữ nào đã tới giờ trước lúc khôi phục bị bỏ (có thể đã gửi rồi), bot nói trong nhóm và tính vào bản tóm tắt khôi phục; tin chưa tới giờ vẫn được giữ.

## Chế độ

Bắt đầu ở `auto` ("tự động", `managementOnly`): tính năng chỉ viết vào nhóm điều hành, nhóm thử nghiệm, tin nhắn riêng với ban quản lý và (chỉ khi được duyệt #A) các nhóm chính, nên bản nháp không bảo vệ ai mà chỉ làm bot như không trả lời. Gửi thông báo vẫn cần duyệt #A, giờ im lặng vẫn áp dụng. Nếu chuyển xuống shadow ("nháp") trên trang quản trị: mọi câu trả lời chỉ là bản nháp, bot chưa nói gì và chưa xin duyệt gì; việc cấp vai trò BQL lần đầu và quản trị viên từ tệp cấu hình vẫn được làm. Ở chế độ `confirm`, "Trạng thái", "Đã gửi gì", "Hướng dẫn" vẫn trả lời ngay; gửi thông báo chỉ cần đúng một lần duyệt (bản xem trước). Bước gửi thật luôn cần ban quản lý duyệt, kể cả ở `auto`.

## Có thể sai ở đâu

Chưa chọn nhóm điều hành hoặc nhóm thử nghiệm: bot không gửi tin buổi sáng, báo trên trang quản trị. Lớp chưa có nhóm chính trong sổ nhóm: bot nói chưa thấy và không gửi gì. Lệnh gõ trong một nhóm khác (không phải nhóm điều hành hay thử nghiệm): bot không phản hồi gì, vì bot chỉ trả lời ở hai nhóm này và tin nhắn riêng của người có vai trò.

## Tắt

Đặt chế độ của "control-room" về `off` ("tắt") ở mục Tính năng của trang quản trị.

## Cài đặt

Phạm vi `control-room`: `digestAt` 07:30, `broadcastTargets` `main-groups`. Mặc định nằm trong `packs/linglot/config/defaults.yaml`. Trên một máy, sửa ở Bảng điều khiển, mục Cài đặt, phần “Sửa cài đặt” (dòng gập “Phòng điều khiển”: giờ gửi tin sửa được; nơi gửi thông báo chỉ xem, Tri đổi).

## Tin vào nhóm chính phải được duyệt (BS-1 §4)

Ba tin Vinh tự gửi vào nhóm chính: nhắc lịch học trước 30 phút, bảng thứ Sáu, bảng thứ Hai. Mọi tin khác, từ tính năng nào cũng vậy, được giữ lại và đưa vào nhóm điều hành (thao tác `operations.post`): nêu nhóm nhận và **nguyên văn** tin. Cô Hà hoặc cô Hiền trả lời:

- "duyệt": gửi đúng tin đó, một lần. Trong nhóm, một chữ "duyệt" hay "không" là đủ khi chỉ có một yêu cầu đang chờ; có từ hai yêu cầu thì ghi mã hoặc trích tin. "ok" một mình không tính.
- "sửa: …": tin mới (hoặc "sửa: đổi X thành Y", "sửa: bỏ X"); Vinh đưa bản mới lên để duyệt lại.
- "không": không gửi.

Không ai trả lời trong 24 giờ: không gửi. Hai người trả lời khác nhau thì theo chủ trung tâm (đánh dấu ở Bảng điều khiển, "Người và vai trò"): tin còn chờ thì dừng lại, tin đã đi thì Vinh nói là không rút lại được.

English: three posts go to a class's main group without asking (the 30-minute lesson reminder, the Friday table, the Monday table). Any other one is held and put to the control group with the receiving group and the exact text; "duyệt", "sửa: …" (a new draft to approve) or "không". The owner's answer wins while the message still waits.
