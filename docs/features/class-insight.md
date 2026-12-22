# Tình hình lớp / Class insight (class-insight)

## Mục đích

Ban quản lý, chuyên môn và giáo viên hỏi Vinh tình hình các lớp bằng lời thường ("lớp nào đang chậm?", "lớp B2.2 tuần này
thế nào?") và nhận câu trả lời từ dữ liệu thật: bài đã nộp, kế hoạch tuần, thống kê, việc làm muộn, tin phụ huynh đang chờ.
Ban quản lý có thể nhờ Vinh nhắc giáo viên việc đang chờ. Không gửi gì cho gia đình.

## Ai dùng

- **Ban quản lý (BQL), chuyên môn**: xem mọi lớp, một khối hoặc một lớp; tóm tắt tuần.
- **BQL**: nhờ nhắc giáo viên (`staff.remind`).
- **Giáo viên, trợ giảng**: xem lớp của mình. Hỏi mọi lớp thì Vinh nói lịch sự rằng phần này chỉ BQL và chuyên môn xem.

Hỏi trong nhóm của gia đình: Vinh chỉ nói một câu ngắn ở đó, câu trả lời gửi qua tin riêng.

## Khi nào chạy

Khi có người hỏi (lệnh hoặc lời thường). Bản tin sáng (`control-room`) có thêm mục "Bài nộp muộn hôm qua".

**Lớp "đang chậm"** (tuần thứ 2 đến Chủ nhật hiện tại): phần bài đã nộp dưới `progress.behindBelow`, tính trên bài đã đến hạn
hoặc đến hạn trong `progress.horizonDays` ngày tới (bạn tạm dừng nhắc hoặc được gia hạn không bị tính thiếu); hoặc lớp có buổi
học trong tuần mà chưa có kế hoạch tuần. Câu trả lời kèm lý do từ dữ liệu: bài dưới mức, kế hoạch, thống kê chờ duyệt, việc làm
muộn, tin phụ huynh đang chờ. Chỉ nêu sự việc, không nhận xét lớp hay học sinh.

## Theo quy định nào

Điều 7.1, 12.2 (theo dõi tiến bộ, báo học sinh không làm bài); Điều 16 (các mức K12).

## Vinh tự xem / Connectors

Vinh đọc thẳng các nguồn của trung tâm rồi tự nối lại, xem nhiều nơi trong một lượt khi cần. Tất cả chỉ đọc.

| Nguồn | Có gì |
|---|---|
| `class.open` | Hồ sơ lớp: lịch, kế hoạch, bài tập, ai nộp ai thiếu, giáo viên, học viên và nhóm Zalo của từng bạn, link file, link phòng |
| `student.open` | Hồ sơ một bạn: bốn tuần bài và giờ nộp, điểm, bài đã chấm, vắng, gia đình đã báo gì |
| `sheet.open` | File Google Sheets của lớp: tên các tab, nội dung một tab, tìm chữ trong tab |
| `sheet.edit` | Sửa ô trong file Google Sheets của lớp khi quản lý nhờ, ở tab nào cũng được (trừ tab thử nghiệm của thầy cô); không ghi đè công thức; "trả lại như cũ" được |
| `zalo.open` | Các nhóm Vinh đang ở, thành viên, tin gần đây Vinh còn giữ |
| `zalo.unsend` | Thu hồi tin chính Vinh đã gửi trong một nhóm (chữ và ảnh gửi cùng lúc); quá hạn của Zalo thì Vinh nói là không thu hồi được |

Hồ sơ của lớp đang nói tới (lớp được nhắc trong tin, lớp của nhóm, hay lớp vừa nói trước đó) được mở sẵn trước khi Vinh đọc tin.
Ban quản lý xem mọi lớp; giáo viên, trợ giảng xem lớp của mình; phía gia đình là `child.open` (`family-qa`), chỉ con của họ.

## Lệnh

Lệnh chỉ đọc; gõ ở nhóm điều hành, nhóm nhân viên hoặc tin riêng, hoặc hỏi bằng lời thường.

| Lệnh | Ví dụ (tiếng Việt / English) | Ai |
|---|---|---|
| `progress.overview` | "lớp nào đang chậm", "tiến độ các lớp B2" / "which classes are behind" | BQL, chuyên môn |
| `week.summary` | "tuần này ổn không" / "summary of this week" | BQL, chuyên môn |
| `staff.remind` | "nhắc giáo viên lớp B2.2" / "remind the teacher of B2.2" | BQL |

`staff.remind` tìm việc đang chờ giáo viên của lớp (kế hoạch tuần, thống kê chờ duyệt, tin phụ huynh chờ trả lời), đọc lại câu
sẽ gửi và chỉ gửi khi BQL đồng ý. Mỗi lớp một lần một ngày; không có việc chờ hoặc lớp chưa có giáo viên thì nói rõ.

## Tin nhắn mẫu

`packs/linglot/templates/class-insight/` (`staff-remind`, tin riêng cho giáo viên, `language.staff`):
"Ban quản lý nhờ em nhắc cô: lớp C1.2 còn việc đang chờ cô: duyệt kế hoạch tuần 28/12. Cô xem giúp em nhé." /
"The management asked me to remind you: class C1.2 has something waiting on you: approve the weekly plan for the week of 28/12.
Please have a look."

Ví dụ trả lời "lớp nào đang chậm?":

```
Tuần 21/12–27/12 có 2 lớp đang chậm:
- B1.7: mới 40 % bài đã nộp (Workbook 40 % (hạn 25/12))
- C1.2: chưa có kế hoạch tuần
Các lớp khác (1) ổn.
```

## Duyệt

`staff.remind` chờ BQL đồng ý câu đọc lại. Các lệnh xem không cần duyệt.

## Chế độ

Bắt đầu ở "nháp": tin nhắc giáo viên chỉ là bản nháp; các lệnh xem vẫn trả lời. "Cần duyệt" và "tự động" như nhau.

## Có thể sai ở đâu

- Bài nộp chưa được xếp vào bài nào thì chưa tính là đã nộp; phần trăm có thể thấp hơn thực tế đến khi thầy cô ghi nhận.
- `weekly-stats`, `handoff` hay `weekly-plan` chưa chạy: dòng tương ứng để trống, không báo lỗi.
- Chuyên môn hỏi mọi lớp ở nhóm nhân viên hoặc tin riêng thì được mời hỏi ở nhóm điều hành.

## Tắt

Đặt chế độ của "class-insight" về "tắt" ở mục Tính năng của Bảng điều khiển. Mục "Bài nộp muộn hôm qua" của bản tin sáng vẫn còn
(thuộc `control-room`).

## Cài đặt

Phạm vi `class-insight`, sửa được theo từng lớp:

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `progress.behindBelow` | 0.7 | Lớp đang chậm khi phần bài đã nộp dưới mức này |
| `progress.horizonDays` | 3 | Tính cả bài đến hạn trong số ngày tới |
