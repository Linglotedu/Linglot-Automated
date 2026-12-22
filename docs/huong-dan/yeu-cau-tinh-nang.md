# Nhờ sửa hoặc thêm tính năng cho bot

*English: [Asking for a fix or a new feature](../guides/feature-requests.md)*

Cô không cần biết lập trình để nhờ sửa bot. Cô nhờ một **trợ lý lập trình**: chương trình biết đọc và sửa mã của bot. Trợ lý luôn đọc tệp quy trình của dự án (AGENTS.md) trước, nên làm đúng các bước dưới đây.

## Trước hết: cài đặt, hay cần sửa bot?

Xem trước bot đã làm việc đó chưa: [Dùng Linglot hằng ngày](su-dung.md) kể Vinh làm gì ở từng nhóm và mọi giờ cố định trong tuần.

**Cô tự làm được ngay, không cần nhờ ai:**

- Nói với Vinh trong nhóm điều hành: ai dạy lớp nào, nhóm nào của lớp nào, nhà nào đã được trao đổi, điều Vinh cần nhớ. Cô viết tự nhiên, Vinh hiểu ý.
- Trang **Tính năng**: bật, tắt, chuyển từ "nháp" sang "tự động".
- Trang **Cài đặt**: người và vai trò, khóa AI, nhóm điều hành; phần **Nâng cao** → **Sửa cài đặt** để đổi giờ, con số và ngôn ngữ tin nhắn (cách làm ở [Dùng hằng ngày](su-dung.md)). Dòng nào trang chỉ cho xem thì nhờ Tri đổi.

**Nhờ trợ lý, việc nhỏ:** sửa câu chữ một tin bot gửi; đổi giá trị mặc định cho mọi máy.

**Nhờ trợ lý, việc lớn hơn:** bot làm việc mới hoặc làm khác đi. Phần "lõi" (giới hạn số tin gửi, cách duyệt) thì trợ lý dừng lại và hỏi Tri.

## Chuẩn bị một lần (Tri làm)

Tri cài trợ lý lập trình lên máy của cô, nối sẵn với mã của bot và đặt biểu tượng trên màn hình nền. Lần đầu Tri ngồi cùng cô thử một việc nhỏ.

## Cách nhờ: chép mẫu này

1. Mở Notepad, chép mẫu dưới đây và điền vào chỗ trống.
2. Bấm đúp biểu tượng trợ lý lập trình, dán mẫu vào ô gõ (Ctrl+V), bấm Enter.
3. Trợ lý trả lời bằng tiếng Việt và hỏi lại cô.

Màn hình trông lạ, hay cô không chắc điều trợ lý hỏi, thì **dừng lại**: gửi mẫu đã điền cho Tri qua Zalo.

```
Chào em. Cô là Thu Hà, chủ trung tâm Linglot. Em đọc AGENTS.md rồi làm theo đúng quy trình trong đó nhé.

Cô muốn: <bot làm gì, một hai câu>
Cho ai: <ban quản lý / giáo viên / phụ huynh / học sinh, lớp nào>
Khi nào: <giờ nào, ngày nào, hoặc khi có chuyện gì>
Tin nhắn cô muốn bot gửi (nếu có): "<câu chữ>"
Theo quy định: <điều mấy trong quy chế, nếu cô biết>
Ví dụ: <một tình huống cụ thể>

Em nhắc lại yêu cầu cho cô xác nhận trước khi làm, mỗi lần hỏi một câu.
Làm xong em giải thích: đã đổi gì, cô sẽ thấy gì, và cách bật lên.
```

## Trợ lý sẽ làm gì

1. **Nhắc lại yêu cầu** và chờ cô xác nhận. Chưa rõ thì hỏi, mỗi lần một câu.
2. **Xem có phải cài đặt không.** Nếu cô tự đổi được, trợ lý chỉ cách, không sửa gì.
3. **Tìm quy định** trong quy chế. Quy định mới thì ghi vào trước, kèm ngày và ai yêu cầu.
4. **Viết tài liệu, sửa bot và kiểm tra**, kể cả chạy thử một tuần giả lập (không dùng Zalo thật).
5. **Ghi chú thay đổi** bằng tiếng Việt và tiếng Anh: đây là "Ghi chú cập nhật" cô đọc trước khi cập nhật.
6. **Đưa lên GitHub** và kiểm tra bản mới đã được tạo; kiểm tra tự động báo lỗi thì sửa xong mới làm tiếp.
7. **Giải thích cho cô** đã đổi gì.

Tính năng mới gửi cho gia đình hay nhân viên bắt đầu ở mức **nháp**: bot chỉ soạn, không gửi cho ai.

## Cô duyệt thế nào

Cô không cần đọc mã:

1. **Trước khi làm**: trợ lý nhắc lại yêu cầu; đúng ý thì xác nhận, chưa đúng thì nói lại.
2. **Khi có bản mới**: máy tự cập nhật đêm đó; muốn ngay thì làm như [Cập nhật](cap-nhat.md).
3. **Sau vài ngày nháp**: đọc các bản nháp ở trang **Tính năng**. Đều đúng thì chuyển lên **tự động**; thấy sai thì nhờ trợ lý sửa.

Cho bot gửi vào nhóm chính của lớp: trợ lý chỉ làm khi cô nói rõ là đồng ý.

## Khi nào nhắn Tri

- Trợ lý nói việc này đụng tới phần "lõi".
- Kiểm tra tự động trên GitHub báo đỏ mà trợ lý không sửa được.
- Cô không chắc việc mình muốn là cài đặt hay sửa bot.

## Những điều trợ lý không bao giờ làm

- Đăng nhập Zalo của trung tâm, hay gửi tin thật ngoài nhóm thử nghiệm.
- Tự chuyển một tính năng đang chạy sang mức khác: việc đó cô bấm trên Bảng điều khiển.
- Ghi tên thật học sinh, số điện thoại, khóa hay mật khẩu vào mã: mã của bot ai cũng xem được.
