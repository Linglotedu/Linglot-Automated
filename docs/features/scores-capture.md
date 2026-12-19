# Ghi điểm bài tập / Homework scores (scores-capture)

## Mục đích

Vinh giữ điểm bài tập của tuần để làm bảng thống kê thứ 2: đọc điểm trong ảnh kết quả K12 (TAK12) và Shadowing học viên
gửi, đề xuất mức "Đầy đủ" cho vở ghi đã nộp, và ghi điểm giáo viên, trợ giảng gõ cho cả lớp ("Shadowing B2.2: Minh 95,
An 80"). Ảnh không đọc chắc được thì Vinh không đoán: giáo viên thấy một dòng trong bản thống kê thứ 2 để tự xem.

## Ai dùng

- Học viên và phụ huynh: gửi ảnh kết quả như hằng ngày (tính năng "Nhận bài nộp" thả 👍). Vinh không nhắn gì thêm.
- GV, TA của lớp và BQL: gõ điểm của nhiều bạn một lần; Vinh đọc lại họ tên đầy đủ qua tin nhắn riêng, ghi sau "ok".
- Tính năng thống kê thứ 2 (sau này) đọc các điểm này, đề xuất vở ghi và danh sách ảnh chưa đọc được.

## Khi nào chạy

- **Khi tính năng "Nhận bài nộp" nhận ra một ảnh kết quả K12 hoặc Shadowing** (sự kiện `screenshot.received`, sau khi
  đợt ảnh đã yên 2 phút): Vinh giữ lại để đọc.
- **Mỗi phút**: AI (tầng nhìn ảnh) đọc tối đa `visionPages` (2) ảnh của mỗi lần nộp, theo một khuôn cố định: K12 là số câu
  đúng / số câu giao ("18/20"), Shadowing là điểm trên app. Điểm ghi vào tuần mà bài được giao (`source: screenshot`);
  K12 có mức theo Điều 16 (18/20 = 90% là "Rất tốt"). Mỗi ảnh chỉ đọc một lần, kể cả khi bot khởi động lại.
- **Mỗi phút**: bài vở ghi đã nộp cho bài vở ghi của tuần này hoặc tuần trước được đề xuất mức "Đầy đủ" (`source: bot`,
  là đề xuất để GV duyệt trong bản thống kê thứ 2). Vinh không bao giờ tự đề xuất nhận xét khác (Cẩu thả, Sơ sài...).
- **Khi GV, TA gõ điểm** (xem Lệnh).

## Theo quy định nào

- Điều 14.4: thống kê bài tập tuần gửi lên nhóm chính muộn nhất 12h00 thứ 2.
- Điều 16: tiêu chí K12 (tỷ lệ câu đúng; làm thêm câu vẫn ghi kết quả thực tế), Shadowing (ghi đủ điểm trên app), vở ghi
  (chỉ nhận xét trường hợp đặc biệt: Vinh chỉ đề xuất "Đầy đủ", nhận xét khác do GV).
- Quy trình trợ giảng 7 (thống kê thứ 2).
- Thiết kế tính năng §4.2 (`docs/archive/2026-12-18-feature-architecture.md`) và kịch bản §2, §3
  (`docs/design/2026-12-20-vinh-scenarios.md`).

## Lệnh

| Việc | Ví dụ | Ai | Ghi chú |
|---|---|---|---|
| Ghi điểm (`scores.enter`) | "Shadowing B2.2: Minh 95, An 80"; "K12 B1.7 tuần trước: Hà 18/20, Lan 15/20"; "Workbook B2.2: An 8, Hà 9,5" / "Shadowing B2.2: Minh 95, An 80" | GV, TA của lớp; BQL | Gõ ở nhóm điều hành hoặc nhóm nhân viên. Gõ đúng mẫu "<loại> <lớp>: tên điểm, tên điểm" thì chạy ngay; nói tự nhiên thì Vinh đọc lại câu, chờ "đúng" trước. |

- Loại: Workbook (điểm trên 10), K12 (số câu đúng/số câu giao, ví dụ 18/20), Shadowing và Tóm tắt (điểm trên 100). Vinh
  không đổi thang điểm: "18" cho K12 hay "11" cho Workbook thì Vinh hỏi lại.
- Tên: họ tên đầy đủ, hoặc tên gọi mà chỉ một bạn trong lớp có ("An"). Hai bạn cùng tên ("Minh": Lê Văn Minh, Trần Minh)
  hoặc không có trong danh sách thì Vinh hỏi lại và **không ghi gì cả danh sách**.
- Khi mọi tên đều rõ, Vinh gửi bản đọc lại qua tin nhắn riêng cho chính người gõ (mã #A), ví dụ "Ghi điểm Shadowing lớp
  B2.2 (tuần 21/12–27/12): Lê Văn Minh 95, Lê An 80?"; trả lời "ok" thì ghi. Gửi lại dòng của một bạn để sửa (ghi đè).
- Tuần: "tuần này" hoặc "tuần trước" nếu người gõ nói rõ. Không nói thì Vinh lấy tuần có bài loại đó: tuần này nếu tuần
  này đã có bài, chưa có thì tuần trước (gõ điểm sáng thứ 2 cho tuần vừa xong). Bản đọc lại luôn ghi rõ tuần.
- Cách gõ Vinh không tách được (không có dấu phẩy, viết bằng chữ) thì AI nhanh thử đọc; tên và số AI trả lại phải có
  trong câu đã gõ, nếu không Vinh nhờ gõ lại.

## Tin nhắn mẫu

Không có mẫu gửi gia đình: tính năng không nhắn gì vào nhóm lớp hay nhóm riêng. Trả lời cho GV, TA (song ngữ theo
`language.staff` / `language.control`), ví dụ:

```
“Minh” là bạn nào: Lê Văn Minh, Trần Minh?
```
```
Đã ghi: điểm Shadowing lớp B2.2 (tuần 21/12–27/12): Phạm Minh Hiền 95, Lê An 80. Sai điểm nào thì thầy cô gửi lại dòng của bạn đó, em ghi đè.
```

## Duyệt

Ghi điểm do người gõ: người gõ tự trả lời "ok" bản đọc lại trong tin nhắn riêng (mọi chế độ, cả "cần duyệt"). Đọc ảnh và
đề xuất vở ghi không cần duyệt: thống kê thứ 2 là nơi GV duyệt mọi điểm trước khi đăng.

## Chế độ

- **Nháp** (mặc định): vẫn đọc ảnh và ghi điểm đọc được, đề xuất vở ghi (dữ liệu nội bộ, không gửi đi đâu); "Ghi điểm"
  chỉ trả lời bản đọc lại với "(Chế độ thử: chưa ghi gì.)", không mở duyệt, không ghi.
- **Cần duyệt**, **Tự động**: như trên, và "Ghi điểm" gửi bản đọc lại, ghi sau "ok".
- **Tắt**: không đọc ảnh, không đề xuất, không nhận lệnh.

## Có thể sai ở đâu

- **AI tắt, hết ngân sách, lỗi; ảnh mờ, không thấy số; không tải được ảnh; bot dừng giữa lúc đọc**: không ghi điểm, không
  đoán; ảnh vào danh sách "chưa đọc được" (`unreadScreenshots`) cho dòng của GV trong bản thống kê thứ 2. Dòng đó tự mất
  khi đã có điểm của bạn đó (ảnh sau đọc được, hoặc GV gõ).
- **Điểm GV, TA đã gõ** không bao giờ bị điểm đọc từ ảnh thay thế, và thay điểm đọc từ ảnh của cùng bài, cùng tuần (cả
  khi điểm gõ không gắn vào bài cụ thể nào, ví dụ tuần có hai bài cùng loại).
- **Ảnh xếp nhầm loại** (ảnh vở bị coi là K12): AI trả "không đọc được", thành một dòng cho GV.
- **Tuần có hai bài cùng loại**: điểm gõ tay không gắn vào bài cụ thể nào.

## Tắt

Đặt chế độ của "scores-capture" về "tắt" ở mục Tính năng của Bảng điều khiển. Khi tắt, ảnh kết quả gửi đến không được
đọc (vẫn là bài nộp); thống kê thứ 2 sẽ thiếu điểm K12 và Shadowing, GV phải tự điền.

## Cài đặt

Phạm vi `scores-capture` (mặc định trong `packs/linglot/config/defaults.yaml`; đổi được cho từng lớp ở Bảng điều khiển,
mục Cài đặt, "Sửa cài đặt"):

- `visionPages` (2): số ảnh kết quả tối đa AI đọc cho mỗi lần nộp.
