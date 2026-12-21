# Sổ nhóm Zalo (group-registry)

## Mục đích

Biết mỗi nhóm Zalo của trung tâm là gì: nhóm chính của lớp nào, nhóm riêng của học sinh nào, nhóm 1-1, nhóm giáo viên. Các tính năng sau dựa vào đây để không gửi nhầm nhóm.

Vinh chỉ viết vào một nhóm khi **có người xác nhận** nhóm đó là gì (BS-1 §2). Nhóm riêng còn cần thêm một bước: cô báo đã trao đổi với gia đình (BS-1 §14).

## Ai dùng

Cô Thu Hà, Tri và người có quyền BQL/nhân viên trong nhóm điều hành.

- "đồng bộ nhóm": ban quản lý (BQL) hoặc nhân viên (staff).
- "nhóm chưa khớp": BQL hoặc nhân viên.
- "nhập danh sách <lớp>": chỉ BQL.

## Khi nào chạy

- Đồng bộ danh sách nhóm: ngay sau khi Zalo đăng nhập hoặc kết nối lại (nếu lần đồng bộ trước đã quá 10 phút), sau khi bot khởi động (trong khoảng 10 phút) và mỗi 6 giờ; khi có nhóm đổi tên, thành viên vào/ra, bot bị gỡ khỏi nhóm.
- Nhập danh sách lớp từ bảng tính: mỗi ngày 06:00 và khi gõ "nhập danh sách <lớp>". Bảng tính của mỗi lớp lấy từ bảng các lớp (tính năng "Lịch học các lớp", lệnh "lớp B2.2 bảng tính <link>") trước, rồi mới tới cài đặt cũ `sheets` (giữ nguyên, chỉ để xem, để quay về bản Giai đoạn 0 vẫn có liên kết).
- Tin xác nhận: mỗi ngày 18:00, một tin, tối đa 10 mục, gửi vào nhóm điều hành đã chọn trên trang quản trị.

## Theo quy định nào

BS-1 (§2 các nhóm, §3 nhận dạng người, §14 thêm bỏ nhóm và bật nhóm riêng). Đây là nền cho các tính năng sau: không gửi gì cho gia đình khi chưa có người xác nhận nhóm riêng là của học sinh nào.

## Lệnh

Lệnh (không phân biệt hoa thường, dấu): "đồng bộ nhóm", "nhóm chưa khớp", "nhập danh sách B2.2".

**Cô Hà, cô Hiền nhắn trong nhóm điều hành** (làm ngay, trả lời lại bằng một hai câu, không mã):

| Câu nhắn | Vinh làm gì |
|---|---|
| "thêm nhóm lớp B1.9" | Xác nhận nhóm chính, nhóm "GV B1.9" và các nhóm riêng khớp chắc với danh sách lớp; nhóm nào chưa chắc thì hỏi tên |
| "thêm nhóm B1.9 Nguyễn An" / "bỏ nhóm B1.9 Nguyễn An" | Một nhóm. Bỏ nhóm thì tin đang chờ gửi vào đó cũng bị hủy; thêm lại được |
| "nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9" | Nhóm có tên không theo mẫu |
| "thêm nhóm GV LINGLOT ONLINE" | Xác nhận nhóm giáo viên chung của trung tâm: Vinh đọc tin báo vắng, muộn trong đó (tính năng "Nhắc học sinh vắng, vào muộn"), không bao giờ nhắn vào |
| "đã trao đổi với nhà Minh, An lớp B1.9", "đã trao đổi với cả lớp B1.9" | Bật Vinh trong nhóm riêng của các nhà đó: "Dạ vâng ạ, từ giờ em nhắn trong nhóm riêng của nhà … lớp B1.9." |
| "ngừng nhắn nhà Minh lớp B1.9" | Tắt lại |

Nhóm riêng chưa bật thì không tin nào vào được, từ bất cứ tính năng nào (`directory.voiceOn`, chặn ở hàng đợi gửi tin). Nhóm chuyển sang học sinh khác thì tự tắt.

**Cách đọc tên nhóm** (không phân biệt hoa thường, dấu): `<lớp> NHÓM CHÍNH` là nhóm chính; `GV <lớp>` ("GV B2.11") là nhóm giáo viên của lớp; "GV LINGLOT ONLINE" là nhóm chung cả trung tâm, Vinh chỉ đọc; `<lớp>. <tên học sinh>` là nhóm riêng; tên có `1-1` là nhóm 1-1. Tên nhóm điều hành, thử nghiệm, giáo viên chỉ là gợi ý: nhóm thật được chọn bằng mã nhóm trên trang quản trị.

**Đối chiếu học sinh.** Tên chỉ khác nhau ở dấu (Thu / Thư) luôn bị hỏi. Từ 90% trở lên: tự áp dụng, rồi vào tin xác nhận hằng ngày như một câu "#Gn đúng" để người xác nhận (chưa xác nhận thì chưa gửi gì cho gia đình). Từ 60% đến dưới 90%, hoặc hai bạn cùng điểm: hỏi. Dưới 60%: hỏi "là <tên>". Điều người đã xác nhận thì lần đồng bộ sau không đổi.

## Hai thứ tiếng và lệnh gõ sai

Lệnh tiếng Anh: "Sync groups", "Unmatched groups", "Import list B2.2". Trả lời mã #G cũng nhận tiếng Anh: "#G7 correct", "#G7 wrong", "#G7 is <tên>", "#G7 not a private group", "#G10 keep", "#G10 close" (so khớp nguyên văn sau khi bỏ dấu, không đoán). Tin gửi vào nhóm điều hành theo cài đặt `language.control` (mặc định tiếng Việt rồi tiếng Anh); mẫu tin ở `templates/group-registry/vi/` và `en/`. "Nhóm chưa khớp" chỉ để xem (không cần duyệt) nên gõ sai một chút khi gọi bot vẫn chạy; "Đồng bộ nhóm" và "Nhập danh sách" gõ sai thì bot chỉ nhắc cách gõ đúng.

## Tin nhắn mẫu

Mẫu nằm trong `packs/linglot/templates/group-registry/vi/`.

- Tin xác nhận lúc 18:00: "Linglot cần xác nhận 2 nhóm:" rồi từng dòng `#G7 nhóm "B2.2. Minh Hiền" → Phạm Minh Hiền (B2.2)? Trả lời #G7 đúng / #G7 sai / #G7 là <tên>`.
- Sau "đồng bộ nhóm": "Đã đồng bộ 40 nhóm: 1 nhóm mới, 0 nhóm đổi tên, 0 nhóm bot không còn trong." và, nếu còn việc, "Còn 2 nhóm cần xác nhận (gõ "nhóm chưa khớp" để xem)."
- Sau một câu trả lời: "Đã ghi nhận #G7: nhóm "B2.2. Minh Hiền" là của Phạm Minh Hiền (B2.2)."
- Lần nhập danh sách đầu: "Đã nhập danh sách lớp B2.2: 11 học sinh."

## Duyệt

**Trả lời mã #G.** "#Gn đúng", "#Gn sai", "#Gn là <tên>", "#Gn không phải nhóm riêng"; với bạn rời lớp: "#Gn giữ" hoặc "#Gn đóng"; với nhóm đổi tên sang lớp khác: "#Gn đúng" (chuyển lớp) hoặc "#Gn sai" (giữ). Ở chế độ shadow các câu trả lời không có tác dụng.

**Danh sách lớp.** BQL bảo đọc lại danh sách thì Vinh cập nhật ngay và nói ai vào, ai nghỉ; phần dưới đây nói về lần tự đọc hằng ngày. Lần nhập danh sách đầu tiên của một lớp được áp dụng ngay. Các lần sau, nếu bảng tính khác với danh sách bot đang có, bot gửi phần khác biệt vào nhóm điều hành để duyệt (#A) rồi mới cập nhật. Ở chế độ shadow chỉ mô tả, không cập nhật.

## Chế độ

Bắt đầu ở "tự động" (`auto`, `managementOnly`): tính năng chỉ viết vào nhóm điều hành và nhóm thử nghiệm. Nếu chuyển xuống "nháp" (shadow): bot vẫn đồng bộ và phân loại nhóm, nhưng tin xác nhận và các câu trả lời chỉ là bản nháp (xem ở mục Tính năng của trang quản trị), các câu trả lời #G không có tác dụng, danh sách lớp chỉ được mô tả chứ không cập nhật.

**Vai trò trong nhóm riêng.** Đoán học sinh (hs) hay phụ huynh (ph) từ tên hiển thị và cách xưng hô; chỉ đọc tin nhắn khi trung tâm đã bật lưu nội dung tin nhắn gia đình cho lớp đó. Dưới 0,7 là "chưa rõ". Tên dạng "Me + tên học sinh - tên mẹ" là phụ huynh; "Gv - Tên" không bao giờ được coi là gia đình, cũng không tự có vai trò giáo viên (cô Hiền phân công: "Lớp B1.9: GV chính cô Lan, trợ giảng cô Mai"). Chỉ đoán được hai vai trò học sinh và phụ huynh, chỉ trong nhóm riêng đã xác nhận; người sửa lại thì theo người. Ai chưa rõ mà nhắn trong nhóm riêng đã bật: Vinh không nói gì về học sinh và hỏi nhóm điều hành một lần ("#G15 phụ huynh", "học sinh", "người lạ").

## Có thể sai ở đâu

Tên trùng trong lớp; học sinh đổi tên; nhóm đổi tên sang lớp khác (bot xếp theo tên mới, trừ khi người đã xác nhận). Chưa chọn nhóm điều hành: bot giữ câu hỏi lại và báo trên trang quản trị, không gửi sang chỗ khác. Chưa có khóa Google hoặc liên kết bảng tính: bot báo "chưa cấu hình" và không làm gì. Nhóm điều hành hoặc nhóm thử nghiệm đã chọn mà vắng khỏi danh sách nhóm của Zalo một lần (danh sách thiếu) thì vẫn giữ; chỉ khi hai lần đồng bộ liền nhau đều vắng, hoặc Zalo báo bot đã bị mời ra khỏi nhóm, bot mới coi nhóm là ngừng hoạt động.

## Tắt

Đặt chế độ của "group-registry" về `off` ("tắt") ở mục Tính năng của trang quản trị.

## Cài đặt

Phạm vi `group-registry`: `syncEveryHours` 6, `apply` 0,9, `confirm` 0,6, `maxConfirmPerDay` 10, `confirmAt` 18:00, `rosterImportAt` 06:00, `sheets` (danh sách `{classId, sheetId}`), `names`. Mặc định nằm trong `packs/linglot/config/defaults.yaml`. Trên một máy, sửa ở Bảng điều khiển, mục Cài đặt, phần “Sửa cài đặt” (dòng gập “Sổ nhóm Zalo”: giờ hỏi xác nhận, số mục mỗi ngày và giờ đọc danh sách lớp sửa được; bảng tính của các lớp chỉ xem).

Tính năng được đọc khóa `GOOGLE_SA_JSON` (tài khoản dịch vụ Google) và chỉ được gọi `oauth2.googleapis.com`, `sheets.googleapis.com`.
