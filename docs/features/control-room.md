# Phòng điều khiển / Control room (control-room)

## Mục đích

Cho ban quản lý hỏi bot đang chạy thế nào và đã gửi gì, gửi một thông báo tới nhiều nhóm (xem trước và duyệt), duyệt các tin
vào nhóm chính, bật hay tạm dừng Vinh, và mỗi sáng nhận một tin tóm tắt.

## Ai dùng

Ban quản lý (BQL) và quản trị viên, trong nhóm điều hành, nhóm thử nghiệm hoặc tin riêng. Hai nhóm này được chọn trên Bảng điều
khiển. Ở trong nhóm điều hành không tự cho ai vai trò: chủ trung tâm đánh dấu ban quản lý ở mục Cài đặt, "Người và vai trò"; mã
Zalo trong `admins:` của `machine.yaml` là quản trị viên. Người khác gõ các lệnh này nhận một câu từ chối lịch sự; "hướng dẫn"
thì mọi nhân viên hỏi được.

Người lạ nhắn riêng: Vinh trả lời lễ phép, không nói gì về lớp hay học viên, và (khi bật `conversation.outsiderPerHour`) chuyển
lời họ vào nhóm điều hành, tối đa 3 tin một ngày mỗi người. Mặc định tắt.

## Khi nào chạy

- Khi có người nói (lệnh hoặc lời thường; Vinh dùng các lệnh dưới làm công cụ).
- Tin buổi sáng 07:30 (`digestAt`) vào nhóm điều hành.
- Mỗi phút: theo dõi các đợt gửi và nhả tin giữ tới sáng.

## Theo quy định nào

BS-1 §4 (tin vào nhóm chính phải được duyệt). Cách gửi thông báo: lần lượt từng nhóm, hơn 5 nhóm phải có BQL xác nhận.

## Lệnh

Mỗi lệnh có cách nói tiếng Việt và tiếng Anh; nói tự nhiên cũng được.

| Lệnh | Ví dụ (tiếng Việt / English) | Làm gì |
|---|---|---|
| Trạng thái | "trạng thái" / "status" | Bot, Zalo, hàng đợi, số tin hôm nay, mã #A đang chờ, đợt gửi đang chạy, đang dừng gửi |
| Đã gửi gì | "đã gửi gì hôm nay lớp B1.7" / "what was sent today" | Số tin theo tính năng hoặc theo nhóm, không hiện nội dung |
| Chi phí AI (`ai.spend`) | "chi phí AI tháng này" / "AI spending this month" | Tiền tháng này, hôm nay, theo tính năng |
| Gửi thông báo | "gửi các nhóm B1.7, B2.2: <nội dung>" / "send to groups B1.7, B2.2: …" (cả "tất cả nhóm chính", "thử nghiệm") | Xem trước và duyệt |
| Hủy tin giữ | "hủy tin giữ" / "cancel held" | Bỏ tin đã duyệt đang giữ tới sáng |
| Bắt đầu (`vinh.start`) | "Vinh bắt đầu đi", "Vinh bắt đầu với lớp B1.9 trước" / "Vinh start" | Hỏi lại một lần, rồi mọi tính năng gửi gia đình và giáo viên sang tự động (trừ báo cáo tháng; tính năng đã tắt để yên); nêu lớp thì chỉ lớp đó (`outbox.classes`), Vinh đọc cả lớp trước rồi nói đã biết gì, còn thiếu gì, nhóm nào chưa chắc. Nút **Bắt đầu** ở trang Tính năng làm cùng việc |
| Tạm nghỉ (`vinh.pause`) | "Vinh tạm nghỉ" / "Vinh pause" | Mọi tính năng về nháp, bỏ tin tự động đang chờ |
| Hủy yêu cầu | "hủy yêu cầu #A1" / "cancel request #A1" | Bỏ một yêu cầu chờ duyệt |
| Dừng gửi | "dừng gửi" / "stop sending" | Khẩn cấp, không cần duyệt: hủy đợt gửi đang chạy, bỏ tin giữ tới sáng, giữ mọi tin khác; chỉ nhóm điều hành và tin riêng nhân viên còn nhận |
| Tiếp tục gửi | "tiếp tục gửi" / "resume sending" | Cần BQL duyệt (#A) |
| Hướng dẫn | "hướng dẫn", "hướng dẫn <việc>" / "help" | Chỉ những việc người hỏi làm được ở chỗ đó |

Nội dung thông báo luôn được gửi đúng như người gõ.

## Tin nhắn mẫu

`packs/linglot/templates/control-room/vi/` và `en/` (`language.control`). Bản xem trước thông báo:

```
Xem trước tin gửi tới 2 nhóm:
- B1.7 NHÓM CHÍNH
- B2.2 NHÓM CHÍNH
Nội dung:
Mai cả lớp nghỉ học.

Trả lời "ok" kèm mã dưới đây để gửi, hoặc "không" để hủy.
#A1
```

**Tin buổi sáng** (một tin dù có nhiều bản nháp): tình trạng bot, tin đã gửi hôm qua, bản nháp theo tính năng, nhóm chưa xác nhận,
cảnh báo (nghiêm trọng đứng đầu), thành viên mới; rồi theo lớp, mục nào trống thì ẩn: buổi học hôm nay, kế hoạch chờ duyệt, việc làm
muộn hôm qua (sự việc, không số tiền), việc bị bỏ khi máy tắt, ghi file chờ lâu, nhân viên chưa nhắn riêng được, lớp chưa có nhóm
giáo viên, tin phụ huynh chờ quá lâu, bài nộp muộn hôm qua kèm lý do gia đình báo.

## Duyệt

**Thông báo.** Bản xem trước vào nhóm điều hành với mã #A; BQL đồng ý (ghi mã, trích bản xem trước hoặc thả 👍) thì gửi, từng nhóm
cách nhau 15–40 giây, báo tiến độ tối đa hai tin. Nội dung không đổi sau khi xem trước: muốn đổi thì gõ lệnh mới. Không kịp gửi xong
trước giờ im lặng (nếu có đặt) thì giữ tới lúc hết giờ đó và báo. Trước khi gửi, bot kiểm tra lại chế độ, nơi gửi và quyền; không qua thì bỏ và nói lý do.

**Tin vào nhóm chính (BS-1 §4).** Ba tin Vinh tự gửi vào nhóm chính: nhắc lịch học trước 30 phút, bảng thứ Sáu, bảng thứ Hai. Mọi
tin khác được đưa vào nhóm điều hành (`operations.post`) với nhóm nhận và nguyên văn tin. Ban quản lý trả lời "duyệt" (gửi đúng
tin đó một lần), "sửa: …" (bản mới, duyệt lại) hoặc "không"; trả lời bằng lời khác thì Vinh hiểu theo ý. Có từ hai yêu cầu đang chờ
thì ghi mã hoặc trích tin. 24 giờ không ai trả lời thì không gửi. Hai người trả lời khác nhau thì theo chủ trung tâm khi tin còn chờ.

English: three posts go to a main group without asking (the 30-minute reminder, the Friday table, the Monday table); any other one
is put to the control group with its target and exact text, for "duyệt", "sửa: …" or "không".

## Chế độ

Bắt đầu ở "tự động" (`managementOnly`: chỉ viết cho ban quản lý; nhóm chính chỉ khi được duyệt). Chuyển xuống "nháp" thì mọi câu
trả lời chỉ là bản nháp.

## Có thể sai ở đâu

- Chưa chọn nhóm điều hành: không có tin buổi sáng, Bảng điều khiển báo.
- Lớp chưa có nhóm chính: bot nói chưa thấy và không gửi.
- `broadcastTargets: test-only`: duyệt xong chỉ gửi vào nhóm thử nghiệm, bot nói rõ.

## Tắt

Đặt chế độ của "control-room" về "tắt" ở mục Tính năng của Bảng điều khiển.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `digestAt` | 07:30 | Giờ tin buổi sáng (sửa được trên trang) |
| `broadcastTargets` | `main-groups` | Nơi thông báo được gửi; `test-only` chỉ nhóm thử nghiệm (chỉ xem, Tri đổi) |
