# Ghi điểm bài tập / Homework scores (scores-capture)

## Mục đích

Vinh giữ điểm bài tập của tuần cho bảng thống kê thứ 2: đọc điểm trong ảnh kết quả K12 (TAK12) và Shadowing học viên gửi, và ghi
điểm giáo viên, trợ giảng gõ cho cả lớp ("Shadowing B2.2: Minh 95, An 80"). Ảnh không đọc chắc thì Vinh không đoán.

## Ai dùng

- Học viên và phụ huynh: gửi ảnh kết quả như hằng ngày; Vinh không nhắn gì thêm.
- GV, TA của lớp và BQL: gõ điểm của nhiều bạn một lần; Vinh ghi rồi nói lại họ tên đầy đủ kèm điểm.

## Khi nào chạy

- Khi [nhận bài nộp](submissions.md) nhận ra một ảnh kết quả K12 hoặc Shadowing: mỗi phút AI đọc tối đa `visionPages` (2) ảnh mỗi lần
  nộp, một lần mỗi ảnh. K12 là số câu đúng / số câu giao ("18/20"), có mức theo BS-1 §10 (18 "Rất tốt", 15 "Tốt", 10 "Khá", 7
  "Đạt"); Shadowing là điểm trên app. Điểm ghi vào tuần bài được giao.
- Khi GV, TA gõ điểm.

## Theo quy định nào

Điều 14.4 (thống kê tuần muộn nhất 12h00 thứ 2), Điều 16 (tiêu chí K12, Shadowing, vở ghi), Quy trình trợ giảng 7.

## Lệnh

Ghi điểm (`scores.enter`), GV, TA của lớp, BQL; gõ theo mẫu hay nói tự nhiên đều được: "Shadowing B2.2: Minh 95, An 80", "K12 B1.7
tuần trước: Hà 18/20, Lan 15/20", "Workbook B2.2: An 8, Hà 9,5".

- Thang điểm: Workbook, bài viết, tóm tắt trên 10; K12 số câu đúng/số câu giao; Shadowing trên 100. Số ngoài thang thì Vinh hỏi lại.
- Tên trùng hai bạn hoặc không có trong lớp: Vinh hỏi chỗ chưa rõ và chưa ghi phần nào của danh sách đó. Vinh chỉ ghi con số người
  đó đã viết.
- Tuần: theo lời người gõ; không nói thì tuần gần nhất có bài loại đó. Câu trả lời luôn ghi rõ tuần. Sai điểm nào thì gửi lại dòng
  của bạn đó (ghi đè).

## Tin nhắn mẫu

Không nhắn gì cho gia đình. Trả lời GV, TA, ví dụ: "Đã ghi: điểm Shadowing lớp B2.2 (tuần 21/12–27/12): Phạm Minh Hiền 95, Lê An
80. Sai điểm nào thì thầy cô gửi lại dòng của bạn đó, em ghi đè."

## Duyệt

Điểm người gõ được ghi ngay. GV duyệt mọi điểm ở bảng thống kê thứ 2 trước khi đăng.

## Chế độ

Bắt đầu ở "nháp": vẫn đọc ảnh và ghi điểm đọc được (dữ liệu nội bộ); điểm gõ tay chỉ được đọc lại kèm "(Chế độ thử)", không ghi.
"Cần duyệt", "tự động": ghi ngay.

## Có thể sai ở đâu

- **AI lỗi hay hết ngân sách, ảnh mờ, không tải được ảnh**: không ghi, không đoán; ảnh vào danh sách "chưa đọc được" cho GV trong
  bảng thống kê thứ 2, tự mất khi đã có điểm của bạn đó.
- **Điểm GV, TA đã gõ** không bao giờ bị điểm đọc từ ảnh thay thế.
- **Ảnh xếp nhầm loại**: AI trả "không đọc được", thành một dòng cho GV.

## Tắt

Đặt chế độ của "scores-capture" về "tắt" ở mục Tính năng. Ảnh kết quả vẫn là bài nộp nhưng không được đọc; GV tự điền điểm.

## Cài đặt

Phạm vi `scores-capture`, đổi được cho từng lớp: `visionPages` (2), số ảnh tối đa AI đọc mỗi lần nộp.
