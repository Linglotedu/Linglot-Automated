# Sổ nhóm Zalo / Group registry (group-registry)

## Mục đích

Biết mỗi nhóm Zalo của trung tâm là gì: nhóm chính của lớp nào, nhóm riêng của học sinh nào, nhóm 1-1, nhóm giáo viên. Các tính
năng khác dựa vào đây để không gửi nhầm nhóm.

**Đọc tên nhóm** (không phân biệt hoa thường, dấu): `<lớp> NHÓM CHÍNH` là nhóm chính; `GV <lớp>` là nhóm giáo viên của lớp;
"GV LINGLOT ONLINE" là nhóm chung của trung tâm, Vinh chỉ đọc; `<lớp>. <tên học sinh>` là nhóm riêng; tên có `1-1` là nhóm 1-1.
Tên bắt đầu bằng GV không bao giờ là nhóm gia đình. Nhóm điều hành và nhóm thử nghiệm được chọn trên Bảng điều khiển.

**Nhóm tự được nhận theo tên** ngay, không ai phải duyệt, bất kể trong nhóm có ai: nhóm chính, nhóm giáo viên, nhóm riêng, nhóm 1-1 và
nhóm giáo viên chung. Tên không theo mẫu thì Vinh đọc cạnh danh sách lớp và vài tên người trong nhóm. Nhóm đã nhận mà đổi tên sang
lớp, bạn hay loại khác thì ngừng gửi vào đó và hỏi.

**Nhóm Vinh đoán được mà chưa chắc** thì hỏi hết trong một tin, kèm điều Vinh đoán ("em thấy mấy nhóm này chắc là của lớp B1.9: … Đúng
không ạ?"). Một lời ừ là ghi nhận cả danh sách; nói "trừ nhóm X" thì nhóm đó để lại. Mỗi nhóm chỉ hỏi một lần. Câu hỏi trước khi bắt
đầu với một lớp cũng nêu những điều đoán đó, và lời đồng ý bắt đầu tính cho đúng những nhóm đã nêu. Hai nhóm cùng nhận một chỗ, hay
nhóm Vinh không đoán được, thì hỏi gộp nhiều nhất mỗi tuần một lần. Lời người nói luôn thắng tên nhóm.

**Bạn nghỉ hẳn, bạn mới vào**: quản lý nhắn trong nhóm điều hành ("An với Minh nghỉ luôn từ hôm nay, thêm mới bạn Gia Hân") là Vinh đổi
danh sách lớp và sửa luôn tab DANH SÁCH của file. Cả dòng của bạn nghỉ, kèm điểm danh cũ, chuyển xuống cuối tab,
cách danh sách vài dòng trống, dưới dòng "HỌC SINH ĐÃ NGHỈ", tên ghi thêm "(nghỉ từ 22/12)"; bạn mới ở dòng trống đầu tiên dưới danh sách,
và số thứ tự được đánh lại. Bạn cũ quay lại thì hồ sơ cũ trở lại. Một tên chưa rõ là ai thì chưa đổi ai cả, Vinh hỏi trước.

**Đối chiếu học sinh** với danh sách lớp (từ file của lớp): từ 90 % trở lên nhận luôn; 60–90 %, hai bạn cùng điểm, hoặc tên chỉ khác
ở dấu thì hỏi. Lớp hoặc bạn chưa có trong danh sách: nhóm được nhận nhưng không nhận tin về học sinh cho tới khi khớp được.

**Ô không phải học viên.** Cột tên trong DANH SÁCH có ô như "Vắng", "Tổng" hay tên giáo viên: Vinh tự nhận ra và bỏ, không cần duyệt.
Không đọc được thì giữ cách cũ (mọi ô là học viên).

**Người trong nhóm giáo viên của lớp** được tính là người của lớp đó, trừ người đã biết là phụ huynh hay học sinh. Các
lệnh chỉ dành cho GV của lớp vẫn cần được phân công.

**Vai trò trong nhóm riêng.** Vinh chỉ đoán học sinh hay phụ huynh (từ tên hiển thị); vai trò nhân viên do ban quản lý phân công.
Người chưa rõ không nghe gì về học sinh và được hỏi trong tin hằng tuần.

## Ai dùng

Ban quản lý (BQL) và nhân viên, trong nhóm điều hành. "Nhập danh sách" chỉ BQL. "Lớp B1.9 có những bạn nào" (`class.students`, chỉ
đọc): BQL, chuyên môn, GV và TA của lớp.

## Khi nào chạy

- Đồng bộ danh sách nhóm: sau khi Zalo kết nối, sau khi bot khởi động, mỗi 6 giờ, và khi nhóm đổi tên, thành viên vào ra, bot bị gỡ.
- Đọc danh sách lớp từ file: mỗi ngày 06:00, khi file thay đổi (thấy giống nhau ở hai lần đọc liền), khi lưu link file, và khi được bảo.
- Hỏi về nhóm chưa rõ: 18:00, một tin, tối đa 10 mục, nhiều nhất 7 ngày một lần, vào nhóm điều hành.

## Theo quy định nào

BS-1 (§2 các nhóm, §3 nhận dạng người, §14 thêm bỏ nhóm).

## Lệnh

Lệnh gõ: "đồng bộ nhóm" / "sync groups", "nhóm chưa khớp" / "unmatched groups", "nhập danh sách B2.2" / "import list B2.2".

Ban quản lý nói trong nhóm điều hành (làm ngay, trả lời một hai câu):

| Câu nhắn | Vinh làm gì |
|---|---|
| "thêm nhóm lớp B1.9" | Nhận nhóm chính, nhóm "GV B1.9" và các nhóm riêng khớp chắc; nhóm chưa chắc thì hỏi |
| "thêm nhóm B1.9 Nguyễn An" / "bỏ nhóm B1.9 Nguyễn An" | Một nhóm; bỏ nhóm thì tin đang chờ gửi vào đó cũng bị hủy |
| "nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9" | Nhóm có tên không theo mẫu |
| "thêm nhóm GV LINGLOT ONLINE" | Xác nhận nhóm giáo viên chung: Vinh đọc, không tự nhắn vào (trừ tin điểm danh chuyển tiếp) |
| "nhóm Bé Bi là của bạn Nguyễn An lớp B1.9" | Nhóm riêng có tên không khớp |
| "ngừng nhắn nhà Minh lớp B1.9" / "nhắn lại nhà Minh lớp B1.9" | Tắt hẳn hoặc bật lại nhóm riêng của nhà đó (`directory.voiceOn`) |

## Tin nhắn mẫu

`packs/linglot/templates/group-registry/vi/` và `en/` (`language.control`). Tin hỏi 18:00: "Có 2 chỗ em chưa chắc, cô cho em biết
với ạ:" rồi từng dòng `- Nhóm “B2.2. Mi An” là của bạn nào lớp B2.2 ạ? (#G7)`. Sau đồng bộ: "Đã đồng bộ 40 nhóm: 1 nhóm mới, 0 nhóm
đổi tên, 0 nhóm bot không còn trong."

## Duyệt

**Mã #G.** Trả lời "#G7 đúng", "#G7 sai", "#G7 là <tên>", "#G7 không phải nhóm riêng"; bạn rời lớp: "#G7 giữ" / "#G7 đóng" (tiếng
Anh: correct, wrong, is <name>, not a private group, keep, close). "Đúng hết rồi" xác nhận các nhóm nêu trong tin gần nhất.

**Danh sách lớp.** Lần đọc đầu tiên áp dụng ngay; BQL bảo đọc lại thì cập nhật ngay và nói ai vào, ai nghỉ. Lần tự đọc hằng ngày mà
file khác danh sách đang có thì phần khác biệt chờ duyệt (#A) trong nhóm điều hành.

## Chế độ

Bắt đầu ở "tự động" (`managementOnly`). Ở "nháp": vẫn đồng bộ và phân loại, nhưng tin hỏi là bản nháp, trả lời #G không có tác dụng,
danh sách lớp không cập nhật.

## Có thể sai ở đâu

- Tên trùng trong lớp, học sinh đổi tên, nhóm đổi tên sang lớp khác: Vinh hỏi.
- Chưa chọn nhóm điều hành: câu hỏi được giữ lại, Bảng điều khiển báo.
- Chưa có khóa Google hoặc link file lớp: báo "chưa cấu hình", không làm gì.
- Nhóm đã chọn vắng khỏi danh sách Zalo một lần thì vẫn giữ; vắng hai lần liền hoặc Zalo báo bot bị mời ra mới coi là ngừng.

## Tắt

Đặt chế độ của "group-registry" về "tắt" ở mục Tính năng của Bảng điều khiển.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `syncEveryHours` | 6 | Đồng bộ danh sách nhóm |
| `apply`, `confirm` | 0.9, 0.6 | Mức khớp tên để nhận luôn, để hỏi |
| `confirmAt`, `maxConfirmPerDay` | 18:00, 10 | Giờ và số mục của tin hỏi |
| `rosterImportAt` | 06:00 | Giờ đọc danh sách lớp |
| `sheets`, `names` | | Cài đặt cũ, chỉ xem |

Tính năng được đọc khóa `GOOGLE_SA_JSON` và chỉ gọi `oauth2.googleapis.com`, `sheets.googleapis.com`.
