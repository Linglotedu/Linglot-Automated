# Tình hình lớp / Class insight (class-insight)

> Ghi chú trước buổi học (`brief.*`) đã bỏ từ 21/12/2026 (BS-1 không yêu cầu): không còn tin 30 phút trước buổi học, không còn lệnh "brief lớp …". Các phần nói về nó bên dưới là lịch sử.
> The pre-class brief is gone since 21/12/2026; what is said about it below is history.

## Mục đích

Ban quản lý, chuyên môn và giáo viên hỏi Vinh tình hình các lớp bằng lời thường ("lớp nào đang chậm?", "lớp B2.2 tuần này
thế nào?", "tuần này ổn không?") và nhận câu trả lời từ dữ liệu thật: bài đã nộp, kế hoạch tuần, thống kê, việc làm muộn,
tin phụ huynh đang chờ. 30 phút trước mỗi buổi học, giáo viên nhận tin riêng "ghi chú trước buổi học" để đầu buổi khen,
nhắc học sinh và hỏi thêm những bạn có điểm bài tập chênh lệch (Quy trình giáo viên 2). Ban quản lý có thể nhờ Vinh nhắn
riêng giáo viên nhắc việc đang chờ. Tính năng không gửi gì cho gia đình.

## Ai dùng

- **Ban quản lý (BQL), chuyên môn**: `progress.overview` (mọi lớp, một khối, một lớp), `week.summary`, và mọi lệnh của lớp.
- **Ban quản lý**: `staff.remind` (nhắn riêng giáo viên nhắc việc đang chờ).
- **Giáo viên, trợ giảng của lớp**: `class.week`, `brief.show` cho lớp của mình. Hỏi mọi lớp (`progress.overview`,
  `week.summary`) thì Vinh trả lời lịch sự rằng phần này chỉ ban quản lý và chuyên môn xem (trong nhóm gia đình thì im lặng).
- **Giáo viên của lớp**: nhận ghi chú trước buổi học qua tin riêng.

Hỏi trong nhóm của gia đình (nhóm chính, nhóm riêng, nhóm 1-1): Vinh chỉ nói một câu ngắn ở đó ("Dạ vâng ạ, em nhắn chị chi
tiết nhé"), câu trả lời gửi qua tin riêng (bảng truy cập, như mọi lệnh chỉ đọc).

## Khi nào chạy

- **Mỗi phút** (việc `tick`): với mỗi buổi học hôm nay đang "dự kiến" (planned) của lớp đang hoạt động, 30 phút trước giờ
  học (`brief.minutesBefore`) Vinh gửi giáo viên của lớp ghi chú trước buổi học, còn gửi được đến giờ bắt đầu. Mỗi buổi một
  lần, kể cả khi máy khởi động lại. Buổi bị huỷ hoặc dời không nhận gì ở giờ cũ (lịch đọc lại mỗi phút). Máy tắt qua giờ học
  thì bỏ, không gửi muộn; bản tin sáng ghi "ghi chú trước buổi học gửi giáo viên" bị bỏ qua. Lớp chưa có giáo viên trong hồ
  sơ thì không gửi.
- **Lệnh gõ hoặc hỏi bằng lời** bất cứ lúc nào (xem "Lệnh").
- **Bản tin sáng** (tính năng `control-room`) thêm mục "Bài nộp muộn hôm qua" (xem dưới). Số tin phụ huynh chờ quá lâu theo
  GV đã có từ tính năng `handoff`.

### Lớp "đang chậm"

Tuần là tuần lịch (thứ 2 đến Chủ nhật) hiện tại. Một lớp đang chậm khi:

- phần bài đã nộp dưới `progress.behindBelow` (mặc định 0.7 = 70 %), tính trên các bài của tuần đã đến hạn hoặc đến hạn trong
  `progress.horizonDays` (3) ngày tới, chỉ các loại bài Vinh nhận được (cùng cài đặt `friday-progress.kinds`; mặc định không
  có bài kiểm tra). Bạn đang tạm dừng nhắc hoặc được gia hạn quá hôm nay không bị tính thiếu; hoặc
- lớp có buổi học trong tuần mà kế hoạch tuần chưa đăng (đang chờ GV duyệt, hoặc chưa có).

Kèm lý do từ dữ liệu của các tính năng khác: từng bài dưới mức (phần trăm, hạn), kế hoạch tuần, thống kê tuần trước đang chờ
duyệt hoặc không được đăng, việc làm muộn trong tuần (sự việc của Chương VI, chỉ sự việc thật, không tính bản nháp), số tin
phụ huynh đang chờ và câu hỏi đã chuyển chưa có trả lời. Chỉ là sự việc, không nhận xét lớp hay học sinh.

### Ghi chú trước buổi học

- **Thống kê tuần trước**: số bạn theo từng mức K12 của Điều 16 (Rất tốt, Hoàn thành, Đạt, Chưa đạt) và thống kê đã đăng hay
  chưa.
- **Cần khen**: các bạn K12 "Rất tốt" tuần trước.
- **Còn thiếu bài**: bài của tuần trước và tuần này đã qua hạn mà Vinh chưa nhận; bạn tạm dừng, bạn được gia hạn và bài đến
  hạn trước khi bạn vào lớp không tính.
- **Bài về nhà cao hơn hẳn bài kiểm tra**: tỷ lệ đúng K12 tuần trước cao hơn điểm bài kiểm tra gần nhất (thang 10, trong
  `brief.testWeeks` tuần) từ `brief.aboveGap` (0.4 = 40 điểm phần trăm) trở lên. Viết thành câu hỏi cho giáo viên, không phải
  kết luận.
- **Học viên mới**: các bạn vào lớp trong `brief.newStudentWeeks` (2) tuần gần đây (Điều 12.3), không tính danh sách đầu tiên
  của lớp.
- Không có gì thì ghi "Không có gì cần lưu ý thêm."

## Theo quy định nào

- Quy trình giáo viên 2: 5 phút đầu buổi điểm qua thống kê bài tập để khen, nhắc nhở, phát hiện học sinh có điểm bài tập
  chênh lệch so với năng lực.
- Điều 7.1, Điều 12.2: theo dõi tiến bộ, phát hiện học sinh không làm bài để báo GV, chuyên môn, BQL.
- Điều 12.3: kèm sát học sinh mới 2 tuần đầu.
- Điều 16: các mức K12.
- Thiết kế `docs/archive/2026-12-18-feature-architecture.md` §4.8; kịch bản `docs/design/2026-12-20-vinh-scenarios.md` §3, §5,
  §6, §8.D.

## Lệnh

Gõ ở nhóm điều hành, nhóm nhân viên hoặc tin riêng (tiếng Việt hay tiếng Anh, có dấu hay không dấu); cũng hiểu khi hỏi bằng
lời thường. Lệnh chỉ đọc có thể được đoán khi gõ sai một chữ.

| Lệnh | Gõ | Ai |
|---|---|---|
| `progress.overview` (lớp đang chậm) | "lớp nào đang chậm", "lớp B2 nào đang chậm" / "which classes are behind" | BQL, chuyên môn |
| `progress.overview` (mọi lớp) | "tiến độ các lớp", "các lớp B2 tuần này nộp bài thế nào" / "progress of the B2 classes" | BQL, chuyên môn |
| `class.week` | "lớp B2.2 tuần này thế nào" / "how is B2.2 this week" | GV, TA của lớp; BQL, chuyên môn |
| `week.summary` | "tuần này ổn không", "tóm tắt tuần này" / "how's the week going", "summary of this week" | BQL, chuyên môn |
| `brief.show` | "brief lớp B2.2" / "brief for B2.2" | GV, TA của lớp; BQL, chuyên môn |
| `staff.remind` | "nhắc giáo viên lớp B2.2" / "remind the teacher of B2.2" | BQL |

`staff.remind` tìm việc đang chờ giáo viên của lớp: kế hoạch tuần (tuần này hoặc tuần sau) chờ duyệt, thống kê tuần trước chờ
duyệt, tin phụ huynh đang chờ trả lời. Vinh đọc lại "Em nhắn riêng giáo viên lớp B2.2 nhắc: … Đúng không ạ?" qua tin riêng và
chỉ gửi sau "đúng"/"ok". Cùng những việc đó, mỗi lớp một lần một ngày; hỏi lại thì Vinh báo đã nhắc lúc mấy giờ. Không có việc
nào đang chờ, hoặc lớp chưa có giáo viên, thì không gửi gì và nói rõ.

## Tin nhắn mẫu

Ghi chú trước buổi học, tin riêng cho giáo viên (`language.staff`, mặc định tiếng Việt rồi tiếng Anh),
`templates/class-insight/vi/brief.md`:

```
Ghi chú trước buổi học lớp B2.2 (20:00 22/12):
Thống kê tuần trước: K12 3 Rất tốt, 10 Hoàn thành, 2 Chưa đạt (thống kê đã đăng)
Cần khen (K12 Rất tốt): Lê An, Đỗ Đức Minh
Còn thiếu bài:
- Phạm Minh Hiền: Workbook (hạn 18/12)
Bài về nhà cao hơn hẳn bài kiểm tra (chỉ để thầy cô hỏi thêm, không phải kết luận):
- Trần Thu Hà: K12 tuần trước 19/20, bài kiểm tra gần nhất 5/10. Thầy cô có muốn hỏi thêm em ấy làm bài ở nhà thế nào không?
Học viên mới:
- Vũ Bảo Ngọc (từ 14/12)
```

`templates/class-insight/en/brief.md`:

```
Before the lesson of B2.2 (20:00 22/12):
Last week's stats: K12 3 Excellent, 10 Complete, 2 Not yet (stats posted)
To praise (K12 Excellent): Lê An, Đỗ Đức Minh
Still missing work:
- Phạm Minh Hiền: Workbook (due 18/12)
Homework far above the latest test (only a question for you, not a conclusion):
- Trần Thu Hà: K12 last week 19/20, latest test 5/10. Would you like to ask how they work at home?
New students:
- Vũ Bảo Ngọc (since 14/12)
```

Nhắc giáo viên (`staff.remind`), tin riêng cho giáo viên, `templates/class-insight/vi/staff-remind.md`:
"Ban quản lý nhờ em nhắc cô: lớp C1.2 còn việc đang chờ cô: duyệt kế hoạch tuần 28/12. Cô xem giúp em nhé." /
`en/staff-remind.md`: "The management asked me to remind you: class C1.2 has something waiting on you: approve the weekly plan
for the week of 28/12. Please have a look."

Trả lời "lớp nào đang chậm?" (ví dụ):

```
Tuần 21/12–27/12 có 2 lớp đang chậm:
- B1.7: mới 40 % bài đã nộp (Workbook 40 % (hạn 25/12))
- C1.2: chưa có kế hoạch tuần
Các lớp khác (1) ổn.
```

Bản tin sáng, mục mới: "Bài nộp muộn hôm qua: - B1.7: Đinh Long nộp muộn Workbook (09:00 27/12); lý do gia đình báo: “…”" /
"Late homework received yesterday: - B1.7: Đinh Long handed in Workbook late (09:00 27/12); reason the family gave: “…”".

## Duyệt

- `staff.remind`: người hỏi (BQL) trả lời "đúng"/"ok" cho câu đọc lại (mã `#A…`, qua tin riêng); hết hạn theo thời hạn duyệt
  chung.
- Các lệnh xem và ghi chú trước buổi học không cần duyệt (chỉ gửi cho nhân viên).

## Chế độ

- Bắt đầu ở **nháp** (shadow): ghi chú trước buổi học và tin nhắc giáo viên chỉ là bản nháp (xem ở mục Tin nháp); các lệnh
  xem vẫn trả lời người hỏi.
- **Cần duyệt** (confirm) và **tự động** (auto): ghi chú gửi giáo viên; `staff.remind` luôn chờ người hỏi xác nhận.
- Tắt: không gửi ghi chú, lệnh không chạy.

## Có thể sai ở đâu

- Lớp chưa có lịch hoặc buổi học không có trong lịch: không có ghi chú. Buổi bị huỷ: không có ghi chú.
- Lớp chưa có giáo viên trong hồ sơ: không gửi ghi chú (bước ghi "failed"), `staff.remind` nói rõ.
- Bài nộp chưa được xếp vào bài nào thì chưa tính là đã nộp; số phần trăm có thể thấp hơn thực tế cho đến khi thầy cô ghi
  nhận (`submission.mark`).
- Điểm bài kiểm tra không ở thang 10 thì không được so sánh (bỏ qua).
- Tính năng `weekly-stats`, `handoff` hay `weekly-plan` chưa chạy: các dòng tương ứng để trống, không báo lỗi.
- Chuyên môn hỏi "lớp nào đang chậm" trong nhóm nhân viên hoặc tin riêng thì được mời hỏi ở nhóm điều hành (bảng truy cập:
  lệnh của mọi lớp là việc của nhiều nhóm).

## Tắt

Đặt chế độ của "class-insight" về "tắt" ở mục Tính năng của Bảng điều khiển. Giáo viên không còn nhận ghi chú trước buổi học;
mục "Bài nộp muộn hôm qua" của bản tin sáng vẫn còn (thuộc tính năng `control-room`).

## Cài đặt

Phạm vi `class-insight`, sửa được theo từng lớp ở Bảng điều khiển, mục Cài đặt, "Sửa cài đặt":

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `progress.behindBelow` | 0.7 | Lớp đang chậm khi phần bài đã nộp dưới mức này |
| `progress.horizonDays` | 3 | Tính cả bài đến hạn trong số ngày tới |
| `brief.minutesBefore` | 30 | Gửi ghi chú trước buổi học bao nhiêu phút |
| `brief.newStudentWeeks` | 2 | Học viên mới trong số tuần đầu |
| `brief.aboveGap` | 0.4 | Hỏi giáo viên khi K12 cao hơn bài kiểm tra gần nhất từ mức này |
| `brief.testWeeks` | 4 | Tìm điểm bài kiểm tra gần nhất trong số tuần này |
