# Điểm từ K12 và web LINGLOT / Results from K12 and the LINGLOT web page (results-import)

## Mục đích

Vinh không mở được K12 hay trang web LINGLOT và không giữ mật khẩu nào. Vì vậy Vinh nhắc cô Hiền trong nhóm vận hành mở hai trang đó
vào giờ cố định, rồi đọc kết quả cô gửi vào nhóm: ảnh chụp danh sách kết quả của từng lớp, bảng dán vào tin nhắn, hoặc file CSV. Vinh đối
chiếu tên với danh sách lớp, ghi điểm K12 (và điểm Shadowing, bài tóm tắt trên web) cho từng bạn, rồi báo lại số bạn đã ghi của từng lớp
và tên các bạn chưa xếp được. Bảng thống kê thứ hai và thứ sáu dùng số liệu này.

## Ai dùng

- Cô Hiền (người được nhắc) và cô Hà (được báo khi 10 phút chưa có): chỉ cần gửi kết quả vào nhóm vận hành.
- Người có vai trò quản lý hoặc nhân viên (BQL, quản trị, chuyên môn, giáo viên, trợ giảng) gửi được; học sinh, phụ huynh hay người lạ
  trong nhóm thì không được đọc.
- Tính năng chỉ viết vào nhóm vận hành. Không có tin nào đến nhóm chính hay nhóm riêng của lớp.

## Khi nào chạy

Mỗi phút bot đọc những gì vừa gửi và xem có đến giờ hỏi không. Giờ hỏi (giờ Việt Nam, đổi được trên Bảng điều khiển):

| Giờ | Hỏi gì | Cho tuần nào |
|---|---|---|
| Thứ sáu 19:30 | K12 và web LINGLOT | tuần này (tạm thời) |
| Chủ nhật 20:00 | K12 | tuần này (chốt) |
| Thứ hai 05:30 | web LINGLOT | tuần vừa qua |

Hỏi xong mà chưa có gì thì nhắc lại mỗi 10 phút (`repeatMinutes`), tối đa 2 giờ (`giveUpMinutes`). Sau 10 phút (`ownerAfterMinutes`)
Vinh báo cô Hà một lần. Bảng đầu tiên của một trang (K12 hay web) đọc được là dừng nhắc trang đó; trang còn lại vẫn được nhắc. Hết 2 giờ
Vinh nói rõ là dừng nhắc và bảng thống kê sẽ ghi "chưa có dữ liệu"; lúc nào có cô cứ gửi, Vinh vẫn đọc. Chưa có lớp nào có học sinh thì
không hỏi gì.

## Theo quy định nào

BS-1, mục 10.7 (cô Hiền mở K12 và web, Vinh đọc, nhắc mỗi 10 phút, báo cô Hà sau 10 phút), mục 15.2 (đọc từ trang cô mở, không giữ
mật khẩu, xin file xuất) và mục 15.3 (lọc theo giờ nộp, không theo giờ đọc), mục 8.15 (Vinh không chấm bài viết và bài tóm tắt, điểm
lấy từ web). Cài đặt: xem `_source` trong `packs/linglot/config/defaults.yaml`.

## Cách đọc

1. **Ai gửi.** Chỉ ảnh, file và bảng của người có vai trò quản lý hoặc nhân viên, trong nhóm vận hành. Nội dung file hay bảng chỉ là
   số liệu: câu nào trong đó nói "làm thế này" thì Vinh không làm. File CSV và bảng dán đọc bằng quy tắc, không qua AI; ảnh đọc bằng
   AI đọc ảnh, và AI chỉ được trả lại danh sách, không có chỗ nào để nó làm việc khác.
2. **Trang nào.** Theo lời người gửi ("K12", "web"), rồi theo chính bảng ("18/20" là K12; cột Shadowing, Tóm tắt là web), rồi theo trang
   Vinh đang chờ. Nếu cả hai đang chờ mà không rõ, Vinh hỏi lại "K12 hay web?" và chưa ghi gì; người gửi nhắn "k12" hoặc "web" trong 30
   phút là Vinh đọc tiếp.
3. **Lớp nào.** Theo mã lớp người gửi viết ("B1.9"), rồi mã lớp in trên ảnh, rồi theo tên: lớp nào có đa số tên trong bảng và hơn hẳn lớp
   khác. Không chắc thì Vinh nói không nhận ra lớp và chưa ghi gì.
4. **Tên.** Tên trong bảng đối chiếu với danh sách lớp. Tên khớp hai bạn ("Minh" khi lớp có hai bạn tên Minh), tên không có trong lớp,
   hai dòng khác nhau cho một bạn: không ghi, Vinh nêu tên ra.
5. **Giờ nộp.** Dòng nộp sau 20:00 Chủ nhật của tuần đó (`closesAt`) bị bỏ và được đếm. Trang không có cột giờ nộp: nhận khi gửi trước 20:00
   Chủ nhật; gửi muộn hơn thì Vinh không ghi gì và xin bản có giờ nộp, vì không biết ai nộp muộn. Chỉ có ngày mà không có giờ, đúng vào
   Chủ nhật, thì Vinh không ghi dòng đó.
6. **Dòng không chắc thì không ghi.** Kết quả không đọc rõ, giờ nộp không đọc được, một dòng thiếu giờ khi các dòng khác có, AI ghi là không
   chắc: Vinh nêu tên bạn và lý do, không ghi.
7. **Điểm giáo viên nhập tay thì giữ.** Nếu giáo viên đã gõ điểm khác cho cùng bài thì điểm giáo viên ở lại và Vinh nói đã giữ.
8. **Đủ cả lớp.** Mọi bạn của lớp đều có trên danh sách (có kết quả hoặc "chưa làm") thì danh sách đủ; hoặc người gửi nói "đủ cả lớp" mà
   không còn dòng nào chưa ghi được. Khi đó bạn không có điểm là chưa làm bài. Chưa đủ thì Vinh nêu tên các bạn chưa thấy, và bảng thống kê
   hiểu là "chưa ai gửi", không phải "chưa làm".
9. **Giới hạn.** Tối đa 6 ảnh một tin, file CSV 512 KB, 300 dòng một bảng, 30000 ký tự bảng dán. Quá thì Vinh nói rõ và xin chia nhỏ.
10. **File Excel (.xlsx, .xls) chưa đọc được.** Máy chưa có thư viện đọc Excel và Vinh không thêm khi chưa cần; Vinh nói thẳng điều đó và
    xin cô lưu thành CSV hoặc chụp ảnh. PDF, Word cũng vậy. Khi có file xuất từ K12 hoặc web, xem mẫu rồi mới quyết định làm tiếp.

Điểm ghi với nguồn `import` (như điểm giáo viên: bot không ghi đè). Mỗi lớp, tuần và trang còn một bản ghi tóm tắt (số bạn, tên chưa xếp
được, số dòng nộp muộn, đủ cả lớp) cho thống kê.

## Lệnh

Không có. Tính năng tự chạy từ tin trong nhóm vận hành.

## Tin nhắn mẫu

Mẫu trong `packs/linglot/templates/results-import/vi/` và `.../en/`, gửi vào nhóm vận hành theo `language.control` (tên bịa):

- Hỏi lần đầu (`ask`): "cô Hiền ơi, đến giờ lấy kết quả K12 và web LINGLOT của tuần 21/12–27/12 rồi ạ. cô Hiền mở K12 và trang web
  LINGLOT, rồi gửi vào nhóm này ảnh chụp danh sách kết quả của từng lớp, hoặc dán bảng vào tin nhắn, hoặc gửi file CSV giúp em nhé. Em
  đọc xong sẽ báo lại số bạn của từng lớp." / "cô Hiền, it is time to collect the K12 and LINGLOT web results of the week 21/12–27/12. …"
- Nhắc lại (`remind`), báo cô Hà (`owner`), dừng nhắc (`giveup`), hỏi K12 hay web (`which-source`).
- Báo lại sau khi đọc (`report`), mỗi lớp một dòng: "B1.9, K12, tuần 21/12–27/12: ghi 3 bạn. Bỏ 1 dòng nộp sau 20:00 Chủ nhật. Chưa ghi
  được: Minh (trùng tên 2 bạn). Chưa thấy: Lê Đức Huy." / "B1.9, K12, week 21/12–27/12: recorded 3 children. Left out 1 line handed in
  after 20:00 on Sunday. …"

## Duyệt

Không có: tính năng chỉ viết cho ban quản lý trong nhóm vận hành.

## Chế độ

- **Nháp (shadow, mặc định):** vẫn đọc và ghi điểm (chỉ là số liệu trong máy), nhưng mọi tin vào nhóm vận hành chỉ là bản nháp.
- **Tự động (auto):** nhắc và báo thật. Bật khi cô Hà đồng ý; đổi chế độ là cài đặt chạy, không sửa mã.
- **Tắt:** không đọc, không nhắc.

## Có thể sai ở đâu

- Ảnh chụp mờ hay bị cắt: Vinh nói đọc không rõ và chưa ghi gì; cô chụp lại. AI hết ngân sách hay lỗi: Vinh nói chưa đọc được lúc này và xin gửi lại sau.
- Bảng đã sửa tay sau khi xuất: nếu tên và giờ nộp rõ thì ghi, còn lại không ghi.
- Cô Hiền gửi ảnh nhưng Vinh ghi nhầm lớp: Vinh luôn nói ra lớp đã ghi; nếu sai, gõ lại mã lớp và gửi lại, bản sau thay bản trước (điểm
  giáo viên gõ tay vẫn được giữ).
- Bot tắt máy lúc cô gửi: tin chờ, đọc sau khi bot chạy lại; tin đang đọc dở không đọc lại (thà mất còn hơn ghi hai lần), cô gửi lại.
- Một ảnh không ai hỏi, không có chữ nào nói là K12/web, gửi khi chưa hỏi gì trong 3 ngày: Vinh để yên, không trả lời.
- Chưa chọn nhóm vận hành: không hỏi được, có cảnh báo từ phần chọn nhóm.

## Tắt

Đặt chế độ của "results-import" về "tắt" ở mục Tính năng của Bảng điều khiển. Điểm đã ghi vẫn còn.

## Cài đặt

Phạm vi `results-import` (mặc định trong `packs/linglot/config/defaults.yaml`; cả máy):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `fridayAt` / `sundayAt` / `mondayAt` | 19:30 / 20:00 / 05:30 | Giờ hỏi |
| `closesAt` | 20:00 | Chủ nhật: sau giờ này bài nộp không tính vào tuần |
| `repeatMinutes` | 10 | Số phút giữa hai lần nhắc |
| `giveUpMinutes` | 120 | Sau bấy nhiêu phút Vinh thôi nhắc |
| `ownerAfterMinutes` | 10 | Sau bấy nhiêu phút chưa có thì báo cô Hà |
| `coordinatorName` / `ownerName` | cô Hiền / cô Hà | Tên gọi trong tin |
| `coordinatorId` / `ownerId` | trống | Mã Zalo để gắn thẻ (chỉ xem trên trang) |
| `maxPictures` / `maxFileKb` / `maxRows` / `maxPasteChars` | 6 / 512 / 300 / 30000 | Giới hạn an toàn |

---

## English summary

Vinh cannot open K12 or the LINGLOT web page and keeps no password, so he asks cô Hiền in the operations group at fixed times (Friday
19:30 for both, Sunday 20:00 for K12, Monday 05:30 for the web page of the week that ended), reminds her every 10 minutes for two hours at
most and tells cô Hà at the first 10. He reads what management or staff send there: a screenshot of each class's list (vision tier), a
table pasted into the message, or a CSV file. Excel files are not read (no spreadsheet library is installed); Vinh says so and asks for CSV
or a picture. He finds the source (K12 or web) and the class from the words, the page and the names, matches names to the class list,
leaves out hand-ins after Sunday 20:00, and tells how many children he recorded per class and which names he could not place. A line he
is not sure of, a name that fits two children and a page without hand-in times sent after Sunday 20:00 are never stored; a mark a teacher
typed stays. File content is only data. The first readable list of a source stops the reminders for it. It writes only to the operations
group, never to a class group; in shadow mode every message is a draft while the marks are still recorded.
