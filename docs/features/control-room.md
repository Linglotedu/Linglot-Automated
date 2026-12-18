# Phòng điều khiển (control-room)

**Mục đích.** Cho ban quản lý hỏi bot đang chạy thế nào, bot đã gửi gì hôm nay, nhờ bot gửi một thông báo tới nhiều nhóm (có xem trước và duyệt), và mỗi sáng nhận một tin tóm tắt.

**Ai dùng.** Ban quản lý (BQL) và quản trị viên (Tri). Người khác gõ các lệnh này sẽ được trả lời lịch sự là việc này chỉ ban quản lý làm được; bot không nhắc lại điều họ đã gõ.

**Nơi dùng.** Nhóm điều hành, nhóm thử nghiệm, hoặc nhắn riêng cho bot (người có vai trò). Hai nhóm này được chọn bằng mã nhóm trên trang quản trị.

**Lệnh** (không phân biệt hoa thường, dấu):
- "Trạng thái" hoặc "Tình hình bot": bot chạy bình thường không, Zalo đã kết nối chưa, bao nhiêu tin đang chờ gửi, hôm nay đã gửi bao nhiêu.
- "Bot đã gửi gì hôm nay" hoặc "Đã gửi gì hôm nay lớp B1.7": số tin đã gửi (chia theo tính năng, hoặc theo từng nhóm của lớp). Không hiện nội dung tin.
- "Gửi các nhóm B1.7, B2.2: <nội dung>", "Gửi các nhóm tất cả nhóm chính: <nội dung>" hoặc "Gửi các nhóm thử nghiệm: <nội dung>".
- "Hủy tin giữ": bỏ các tin đã duyệt nhưng đang giữ tới sáng; bot nói đã hủy bao nhiêu tin.
- "Hướng dẫn", "Giúp", "Help".

**Gửi thông báo.** Bot tìm nhóm chính của các lớp, rồi gửi vào nhóm điều hành bản xem trước (danh sách nhóm, nội dung, mã #A). Ban quản lý trả lời "ok" kèm mã (hoặc 👍) thì bot mới gửi; "không" thì hủy. Nội dung không đổi được sau khi đã xem trước: muốn đổi thì gõ lệnh mới. Mỗi nhóm cách nhau một khoảng ngẫu nhiên (cài đặt chung của hàng đợi, hiện 15 đến 40 giây). Bot báo tiến độ khi xong nửa chừng và khi xong hẳn (tối đa hai tin). Gửi hơn 5 nhóm thì lần duyệt này chính là sự xác nhận của ban quản lý. Nếu không kịp gửi xong trước 21:30, bản xem trước có ghi chú.

**Giai đoạn thử.** Cài đặt `broadcastTargets` mặc định là `test-only`: bản xem trước vẫn hiện đủ các nhóm, nhưng khi duyệt, bot trả lời "Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm" và không gửi gì ngoài nhóm thử nghiệm. Chỉ đổi sang `main-groups` khi cô Hà đồng ý gửi vào nhóm chính.

**Tin buổi sáng** (07:30, một tin vào nhóm điều hành): tình trạng bot, số tin hôm qua đã gửi, số tin nháp theo tính năng, số nhóm chưa có người xác nhận, các cảnh báo mức thông tin và lưu ý từ lần trước, thành viên mới trong phòng điều khiển. Dù có 30 tin nháp vẫn chỉ một tin.

**Vai trò ban đầu.** Lần đầu bot nhận ra nhóm điều hành đã chọn (theo mã nhóm, không theo tên), mọi người trong nhóm (trừ chính bot) được cấp vai trò BQL, đúng một lần. Ai vào nhóm sau đó không tự có quyền: bot chỉ ghi nhận và nêu tên trong tin buổi sáng; quyền do trang quản trị cấp. Các mã Zalo trong `admins:` của tệp cấu hình máy là quản trị viên.

**Chế độ shadow.** Bắt đầu ở shadow: mọi câu trả lời chỉ là bản nháp (xem trên trang quản trị), bot chưa nói gì và chưa xin duyệt gì. Việc cấp vai trò BQL lần đầu và quản trị viên từ tệp cấu hình vẫn được làm ở shadow (nếu không thì không ai dùng được để kiểm tra). Chuyển sang `auto` trên trang quản trị sau lần kiểm tra đầu tiên; tính năng chỉ viết vào nhóm điều hành, nhóm thử nghiệm và (khi được duyệt, sau giai đoạn thử) các nhóm chính. Ở chế độ `confirm`, "Trạng thái", "Đã gửi gì", "Hướng dẫn" vẫn trả lời ngay; gửi thông báo chỉ cần đúng một lần duyệt (bản xem trước).

**Người không có quyền.** Gõ một trong các lệnh ở nhóm điều hành hoặc nhóm thử nghiệm sẽ nhận đúng một câu từ chối lịch sự (không nhắc lại điều đã gõ, không trích dẫn tin). "Giúp" hay "Linglot, bạn làm được gì" từ người bình thường nhận phần hướng dẫn chung của bot.

**Kịp giờ.** Bản xem trước ghi chú nếu không kịp gửi xong trước 21:30. Lúc duyệt bot tính lại: nếu lúc đó không kịp nhưng sáng mai kịp, tin được giữ và bắt đầu gửi lúc 07:00, bot báo trong nhóm. Trước khi gửi bot kiểm tra lại: tính năng phải đang ở `confirm` hoặc `auto` (ở `shadow` tin bị bỏ, chỉ còn bản nháp), cài đặt vẫn cho phép các nhóm đó, người yêu cầu và người duyệt vẫn còn quyền BQL/admin. Không qua được một bước thì tin bị bỏ và bot nói lý do trong nhóm (không thử lại). Tin giữ quá 3 giờ sau giờ hẹn thì hết hạn và bị bỏ; nếu tính năng đang `off` thì tin nằm yên cho tới lúc hết hạn. Thử gửi lỗi 10 lần thì bỏ và báo cảnh báo.

**Quản trị viên từ tệp cấu hình.** Mã bị xóa khỏi `admins:` sẽ mất vai trò admin mà tệp đã cấp; vai trò admin cấp ở trang quản trị thì giữ nguyên. Hai trường hợp đặc biệt: người vốn đã là admin (cấp ở trang quản trị) rồi mới được ghi vào tệp thì bot không ghi nhận là "do tệp cấp", nên sau này xóa khỏi tệp vẫn còn admin; người được tệp cấp rồi bị thu hồi ở trang quản trị nhưng vẫn còn trong tệp thì sẽ được cấp lại ở lần bot khởi động sau.

**Người không có vai trò.** Một câu chat thường (không gọi bot) của người không có vai trò nào thì bot không phản hồi, kể cả khi trùng với một lệnh; câu từ chối chỉ gửi khi người đó gọi bot (gắn thẻ, "Linglot, ...") hoặc đã có một vai trò nào đó.

**Có thể sai ở đâu.** Chưa chọn nhóm điều hành hoặc nhóm thử nghiệm: bot không gửi tin buổi sáng, báo trên trang quản trị. Lớp chưa có nhóm chính trong sổ nhóm: bot nói chưa thấy và không gửi gì. Lệnh gõ trong một nhóm khác (không phải nhóm điều hành hay thử nghiệm): bot không phản hồi gì, vì bot chỉ trả lời ở hai nhóm này và tin nhắn riêng của người có vai trò.

**Tắt.** Đặt chế độ của "control-room" về `off` trên trang quản trị.

**Cài đặt** (phạm vi `control-room`): `digestAt` 07:30, `broadcastTargets` `test-only`. Mặc định nằm trong `packs/linglot/config/defaults.yaml`.
