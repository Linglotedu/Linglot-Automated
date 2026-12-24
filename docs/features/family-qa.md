# Trả lời gia đình / Answers to families (family-qa)

## Mục đích

Phụ huynh và học viên hỏi Vinh những điều trung tâm có sẵn dữ liệu: con đã nộp, còn thiếu bài gì; lịch học; kế hoạch tuần; cách
nộp bài, file sách; điểm đã gửi lên nhóm lớp. Vinh trả lời từ dữ liệu, và không bao giờ nói điều không có trong dữ liệu: câu trả lời
được kiểm tra, có số, ngày, tên, lớp, link hay lời hứa nào không có trong dữ liệu thì Vinh gửi câu mẫu thay vào.

Vinh chỉ trả lời gia đình trong nhóm riêng (hoặc nhóm 1-1) của nhà đó, bật sẵn; nhà nào ban quản lý bảo "ngừng nhắn nhà …" thì
thôi. Không bao giờ trả lời trong nhóm chính.

English: families are answered from data, only in their own private group, unless the management switched that family off.

## Ai dùng

- **Phụ huynh, học viên** trong nhóm riêng: hỏi về con mình và về lớp. Con luôn lấy từ nhóm, không từ câu hỏi: hỏi về bạn khác
  cũng chỉ nhận câu trả lời về con của nhóm đó. Người chưa rõ là ai không nghe gì về học sinh.
- **GV, TA của lớp, chuyên môn, BQL**: cùng các câu hỏi, nêu lớp và tên học viên (công cụ `.staff`; hỏi trong nhóm gia đình thì
  trả lời qua tin riêng).
- **BQL**: soạn "Hướng dẫn nộp bài và file sách" cho từng trình độ (mục Cài đặt).

## Khi nào chạy

Khi có người hỏi. Trong nhóm riêng, câu gọi Vinh được trả lời ngay; câu không gọi được trả lời sau `qa.pgAnswerAfterMinutes` (10)
phút nếu chưa có thầy cô nào trả lời trước. Điểm của một tuần chỉ được báo sau khi thống kê tuần đó đã lên nhóm chính
(`weekly-stats`).

## Theo quy định nào

Điều 9.3, 12.4 (trả lời kịp thời; việc vượt thẩm quyền chuyển GV/BQL); Điều 10.2 (file sách, hướng dẫn nộp bài); Điều 14;
BS-1 §4, §14.

## Lệnh

Không có lệnh gõ: Vinh hiểu câu nói tự nhiên và chọn công cụ.

| Công cụ | Ví dụ |
|---|---|
| `child.open` | "Con em tuần này còn thiếu bài gì không ạ?", "Tối nay con có học không, link Zoom đâu ạ?", "Điểm tuần trước của cháu bao nhiêu?" |
| `howto` | "Cho em xin file sách" / "Can I have the book files?" |

`child.open` là hồ sơ của đúng bạn trong nhóm đó (lịch, link phòng hôm nay, kế hoạch và bài tập ba tuần, đã nộp gì lúc nào, điểm
đã trả hoặc đã công bố, buổi vắng, ghi chú của trung tâm cho gia đình). Hồ sơ được mở sẵn trước khi Vinh đọc tin, nên Vinh trả lời
được mà không phải chọn đúng công cụ. Chưa biết nhóm của bạn nào thì chỉ có phần chung của lớp. Nhân viên có hồ sơ riêng
(`class-insight`) và `howto.staff`.

Vinh **không**: cho đáp án bài tập; nói về bạn khác; nói học phí; hứa (gia hạn, đổi lịch, đổi lớp); nhận xét năng lực; gửi link
Zoom từ trí nhớ (chỉ nói cô đã gửi link trong nhóm lớp lúc mấy giờ).

## Tin nhắn mẫu

Câu mẫu (dùng khi AI tắt, lỗi, hết ngân sách, hoặc câu AI viết không qua kiểm tra) ở `packs/linglot/templates/family-qa/`,
`language.family`. `howto` gửi đúng nguyên văn nội
dung BQL đã soạn; chưa soạn thì `howto-missing` ("Dạ em đã nhờ cô phụ trách gửi tài liệu cho gia đình ạ.") và một cảnh báo cho
BQL, mỗi trình độ một lần.

## Duyệt

Không cần: mọi công cụ chỉ đọc. Không có mã duyệt hay câu đọc lại nào hiện ra trước gia đình.

## Chế độ

Bắt đầu ở "nháp": câu trả lời là bản nháp. "Cần duyệt" và "tự động" như nhau.

## Có thể sai ở đâu

- **AI viết thêm điều không có, nói sai tình trạng bài hoặc tự hứa:** bị chặn, Vinh gửi câu mẫu. Kiểm tra cố ý khắt khe.
- **Nhóm riêng chưa được xác nhận:** Vinh im lặng.
- **Chưa có thống kê nào được gửi:** gia đình nghe "chưa được gửi lên nhóm lớp".
- **Kế hoạch tuần do người đăng tay:** Vinh chỉ nói cô đã gửi trong nhóm lớp.

## Tắt

Đặt chế độ của "family-qa" về "tắt" ở mục Tính năng của Bảng điều khiển. Gia đình hỏi thì không được Vinh trả lời; việc chuyển tin
cho thầy cô (`handoff`) vẫn chạy.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `howto.A2`, `howto.B1`, `howto.B2`, `howto.C1`, `howto.IELTS` | trống | Hướng dẫn nộp bài, file sách cho trình độ đó (tối đa 1500 chữ, có link được). Trống thì cách nộp bài Vinh tự trả lời (chụp gửi vào nhóm này), file sách thì nhờ người gửi |

`qa.pgAnswerAfterMinutes` và công tắc từng nhà (`directory.voiceOn`) là cài đặt của lõi.
