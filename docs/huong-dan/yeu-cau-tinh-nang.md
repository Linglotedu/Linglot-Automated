# Nhờ sửa hoặc thêm tính năng cho bot

*English: [Asking for a fix or a new feature](../guides/feature-requests.md)*

Cô không cần biết lập trình để nhờ sửa bot. Cô nhờ một **trợ lý lập trình**: một chương trình AI biết đọc và sửa mã nguồn của bot. Trợ lý này luôn đọc tệp quy trình của dự án (AGENTS.md) trước, nên làm theo đúng các bước dưới đây.

## Trước hết: đây là cài đặt hay cần sửa bot?

Có những việc cô **tự làm được ngay** trên Bảng điều khiển, không cần nhờ ai. Có những việc phải **sửa bot**, khi đó mới nhờ trợ lý.

**Cài đặt: cô tự đổi, có hiệu lực ngay, không cần cập nhật.**

1. Bật hay tắt một tính năng, chuyển từ "nháp" sang "tự động": trang **Tính năng**.
2. Cho một người mới làm ban quản lý: trang **Cài đặt**, phần **Người và vai trò**.
3. Nhập khóa AI mới, hay chọn nhóm khác làm nhóm điều hành: trang **Cài đặt**.
4. Đổi giờ hay con số có sẵn, ví dụ gửi tin buổi sáng lúc 07:00 thay vì 07:30: trang **Cài đặt**, phần **Nâng cao**, dòng gập **Sửa cài đặt**, dòng gập **Phòng điều khiển**, dòng "Giờ gửi tin buổi sáng vào nhóm điều hành", rồi bấm **Lưu** (cách làm ở [Sử dụng hằng ngày](su-dung.md)). Có cài đặt trang chỉ cho xem, ví dụ "Thông báo được gửi tới" (cho phép gửi vào nhóm chính của lớp): cô nhờ Tri đổi.
5. Chọn ngôn ngữ tin nhắn cho từng nhóm người đọc (tiếng Việt, tiếng Anh hoặc song ngữ): trang **Cài đặt**, phần **Nâng cao**, dòng gập **Sửa cài đặt**, dòng gập **Ngôn ngữ**.

**Đổi nội dung: nhờ trợ lý, việc nhỏ.** Đổi chữ trong tin nhắn, hay giá trị mặc định cho mọi máy, không đổi cách bot làm việc.

1. Sửa câu chữ một tin bot gửi (tiếng Việt, tiếng Anh hoặc cả hai).
2. Đổi giờ mặc định cho cả những máy cài sau này (chứ không chỉ máy này).

**Sửa bot: nhờ trợ lý, việc lớn hơn.** Bot làm thêm việc mới, hoặc làm một việc theo cách khác.

1. Lệnh mới, ví dụ "nhắc lịch học lớp B1.7 vào 18:00 hôm trước".
2. Bot nhận ra một kiểu tên nhóm Zalo mới.
3. Đổi cách bot giới hạn số tin gửi, cách duyệt: đây là phần "lõi", trợ lý sẽ dừng lại và hỏi Tri.

## Bot đã làm được gì (Giai đoạn 1)

Trước khi nhờ thêm, cô xem bot đã có việc đó chưa. Sáu tính năng của Giai đoạn 1 (cách bật ở [Dùng Linglot hằng ngày](su-dung.md), phần "Giai đoạn 1: nhịp tuần"):

- **Lịch học các lớp**: giờ học, ngày bắt đầu, buổi nghỉ, GV, TA, link Zoom, bảng tính của lớp. Đổi bằng lệnh trong nhóm điều hành, không cần nhờ trợ lý.
- **Nhân viên và chuyên môn**: ai là chuyên môn, ai là nhân viên, giờ làm. Đổi bằng lệnh.
- **Theo dõi việc của giáo viên**: nhắc GV link Zoom và báo cáo buổi học, báo ban quản lý khi sát giờ.
- **Kế hoạch tuần**: hỏi bài bổ trợ, soạn kế hoạch, GV duyệt, đăng sáng Chủ nhật.
- **Nhắc hạn nộp bài và buổi học**: nhắc thứ 7 và nhắc lịch học cho lớp mới.
- **Họp chuyên môn thứ 3**: triệu tập, nhắc, ghi xin phép và ai vắng, ai muộn.

Muốn đổi giờ hay chữ của các việc này, hay thêm một việc mới, cô nhờ trợ lý như bên dưới.

## Chuẩn bị một lần (Tri làm)

Tri cài chương trình trợ lý lập trình lên máy của cô, nối sẵn với mã nguồn của bot, và đặt một biểu tượng trên màn hình nền. Lần đầu, Tri ngồi cùng cô thử nhờ một việc nhỏ để cô quen màn hình. Sau đó cô tự làm được.

## Cách nhờ: chép mẫu này

1. Mở Notepad (hoặc Zalo, phần "Cloud của tôi"), chép mẫu dưới đây và điền vào chỗ trống.
2. Bấm đúp biểu tượng trợ lý lập trình trên màn hình nền.
3. Bôi đen cả mẫu đã điền, bấm Ctrl+C, bấm vào ô gõ của trợ lý, bấm Ctrl+V.
4. Bấm Enter. Trợ lý sẽ trả lời bằng tiếng Việt và hỏi lại cô.

Nếu màn hình trông lạ, trợ lý hỏi điều cô không hiểu, hoặc cô không chắc, thì **đừng làm tiếp**: gửi mẫu đã điền cho Tri qua Zalo, Tri sẽ làm giúp.

Mẫu:

```
Chào em. Cô là Thu Hà, chủ trung tâm Linglot. Em đọc AGENTS.md rồi làm theo đúng quy trình trong đó nhé.

Cô muốn: <bot làm gì, một hai câu>
Cho ai: <ban quản lý / giáo viên / phụ huynh / học sinh, lớp nào>
Khi nào: <giờ nào, ngày nào, hoặc khi có chuyện gì>
Tin nhắn cô muốn bot gửi (nếu có): "<câu chữ>"
Theo quy định: <điều mấy trong quy chế, nếu cô biết>
Ví dụ: <một tình huống cụ thể>

Em nhắc lại yêu cầu bằng tiếng Việt cho cô xác nhận trước khi làm. Mỗi lần hỏi cô một câu thôi.
Làm xong em giải thích cho cô: đã đổi gì, cô sẽ thấy gì, và cách bật lên.
```

Ví dụ đã điền:

```
Cô muốn: mỗi tối thứ Năm bot nhắc lớp B1.7 nộp bài.
Cho ai: nhóm chính lớp B1.7.
Khi nào: thứ Năm, 19:00.
Tin nhắn cô muốn bot gửi: "Các em nhớ nộp bài Unit 5 trước thứ Bảy nhé."
Theo quy định: cô không nhớ điều mấy.
Ví dụ: tuần này thứ Năm 24/12.
```

## Trợ lý sẽ làm gì

Theo AGENTS.md, trợ lý làm lần lượt:

1. **Nhắc lại yêu cầu** bằng tiếng Việt và chờ cô trả lời "đúng rồi". Chưa rõ chỗ nào thì hỏi cô, mỗi lần một câu.
2. **Xem có phải cài đặt không.** Nếu cô tự đổi được trên Bảng điều khiển, trợ lý chỉ cách và không sửa gì.
3. **Tìm quy định** trong quy chế của trung tâm. Quy định mới thì ghi vào trước, kèm ngày và ai yêu cầu.
4. **Viết tài liệu** cho tính năng: làm gì, cho ai, khi nào, đúng từng câu bot sẽ gửi (bằng tiếng Việt và tiếng Anh), ai duyệt, có thể sai ở đâu, cách tắt.
5. **Sửa bot và kiểm tra**, gồm cả chạy thử một tuần giả lập trên máy (không dùng Zalo thật).
6. **Ghi chú thay đổi** bằng tiếng Việt, rồi tiếng Anh. Ghi chú này chính là "Ghi chú cập nhật" cô đọc trước khi bấm cập nhật.
7. **Đưa lên GitHub** (trang web nơi Tri cất mã nguồn và các bản của bot) và kiểm tra bản mới đã được tạo. Nếu kiểm tra tự động báo lỗi, trợ lý phải sửa xong mới làm tiếp.
8. **Giải thích cho cô**: đã đổi gì, cô sẽ thấy gì.

Tính năng mới gửi cho phụ huynh, học viên hay nhân viên luôn bắt đầu ở mức **nháp**: trong tuần đầu, bot chỉ soạn nháp, không gửi gì cho ai. Tính năng chỉ gửi cho ban quản lý (nhóm điều hành, nhóm thử nghiệm, tin nhắn cho ban quản lý, báo động) bắt đầu ở mức **tự động**.

## Cô duyệt thế nào

Cô không cần đọc mã. Cô duyệt ở ba chỗ:

1. **Trước khi làm**: trợ lý nhắc lại yêu cầu. Đúng ý thì trả lời "đúng rồi". Chưa đúng thì nói lại chỗ sai.
2. **Khi có bản mới**: mở **Cập nhật Linglot**, đọc "Ghi chú cập nhật", bấm **Đồng ý, cập nhật** (xem [Cập nhật](cap-nhat.md)).
3. **Sau một tuần nháp**: mở **Tính năng**, đọc các bản nháp của tính năng mới. Nếu nhiều ngày liền đều đúng, chuyển lên **cần duyệt**, rồi **tự động**. Thấy sai thì nhờ trợ lý sửa, tính năng vẫn ở nháp.

Riêng việc cho bot gửi vào nhóm chính của lớp (hết giai đoạn thử), trợ lý chỉ làm khi cô nói rõ "đồng ý gửi vào nhóm chính".

## Khi nào nhắn Tri

- Trợ lý nói việc này đụng tới phần "lõi" và cần Tri xem.
- Trợ lý báo kiểm tra tự động (CI: GitHub tự chạy hàng nghìn bài kiểm tra mỗi khi mã nguồn thay đổi; "đỏ" là có bài không qua) bị đỏ mà không sửa được.
- Cô không chắc việc mình muốn là cài đặt hay sửa bot.

## Những điều trợ lý không bao giờ làm

- Đăng nhập Zalo của trung tâm, hay gửi tin thật ngoài nhóm thử nghiệm.
- Tự chuyển một tính năng đang chạy sang mức khác: việc đó do cô bấm trên Bảng điều khiển.
- Ghi tên thật học sinh, số điện thoại, khóa hay mật khẩu vào mã nguồn: mã nguồn của bot ai cũng xem được.
