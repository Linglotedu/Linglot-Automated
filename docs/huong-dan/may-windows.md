# Bot trên máy Windows: cài, cập nhật, chuyển máy

*English: [The bot on a Windows PC](../guides/windows-pc.md)*

> Chỉ dùng khi bot chạy trên một máy Windows. Bot chạy trên máy chủ thì Tri làm theo [Running on a server](../server.md) (tiếng Anh).
>
> **Không bao giờ để hai máy cùng chạy một tài khoản Zalo**: Zalo có thể khoá tài khoản. Bot cũ phải tắt hẳn rồi bot mới mới được chạy.

Xem: [Cài đặt](#cài-đặt), [Cập nhật](#cập-nhật), [Chuyển sang máy khác](#chuyển-sang-máy-khác).

## Cài đặt

Mất khoảng 15 đến 30 phút. Hỏng giữa chừng thì cứ chạy lại: dữ liệu cũ vẫn còn.

**Cần có**: Windows 10 (bản 2004 trở lên) hoặc 11, quyền quản trị, Internet, 5 GB trống; máy cắm điện, để chạy ngày đêm. Điện thoại đang đăng nhập Zalo của tài khoản Linglot. Các khoá Tri gửi; thiếu khoá nào thì bấm Enter bỏ qua, nhập sau ở trang **Cài đặt**.

### Chạy trình cài đặt

1. Mở https://github.com/linglotedu/Linglot-Automated/releases/latest, phần **Assets**, bấm **Linglot-CaiDat.zip**.
2. Bấm chuột phải vào tệp vừa tải, chọn **Properties**. Có ô **Unblock** thì đánh dấu, rồi bấm **OK**.
3. Bấm chuột phải lần nữa, chọn **Extract All…**. Trong thư mục vừa giải nén, bấm đúp **Cai dat Linglot.cmd**.
4. Hiện "Windows protected your PC" thì bấm **More info**, rồi **Run anyway**. Windows hỏi quyền thì bấm **Có**.
5. Cửa sổ đen hỏi lần lượt khoá AI Gemini, mã bot Telegram, mã cuộc trò chuyện Telegram, và đường dẫn kiểm tra từ xa (không bắt buộc; báo Tri khi máy tắt hay mất mạng). Bấm chuột phải để dán, rồi Enter. Chữ không hiện ra là đúng.
6. Chờ tới "Cai dat xong.". Nếu ghi "Cai dat chua xong.", đọc lý do ngay dưới, sửa rồi chạy lại.

Màn hình nền có ba biểu tượng: **Bảng điều khiển Linglot**, **Cập nhật Linglot**, **Báo lỗi cho Tri**.

### Thiết lập ban đầu

Bảng điều khiển tự mở trang **Thiết lập ban đầu**:

1. **Zalo**: quét mã QR **một lần** bằng Zalo của tài khoản Linglot. Sau đó đừng đăng nhập tài khoản này ở Zalo PC hay Zalo Web; Zalo trên điện thoại vẫn dùng được.
2. **Nhóm**: chọn nhóm điều khiển (nhóm Zalo của ban quản lý) và, nếu có, nhóm thử nghiệm; bấm **Lưu nhóm**. Đánh dấu ban quản lý, bấm **Lưu ban quản lý**.
3. **Telegram**: bấm **Lưu và gửi thử**, hoặc **Bỏ qua bước này**.
4. **Mật khẩu**: chỉ cần khi mở Bảng điều khiển từ máy khác.

Trang **Trạng thái** ghi "Zalo: đã kết nối" là xong. Vinh mới chỉ soạn nháp: bước tiếp theo là [cho Vinh chạy thật](bat-dau-chay-that.md).

![Trang Zalo khi bot đã đăng nhập](../images/dashboard-zalo.png)

## Cập nhật

Máy tự cập nhật lúc 03:00: sao lưu, thử, chuyển sang bản mới, theo dõi 5 phút, và tự quay lại bản cũ nếu bản mới không chạy. Hôm đang gửi tin hàng loạt thì để đêm sau.

Các nút ở trang **Bảo trì**, phần **Cập nhật**:

- **Cập nhật bây giờ**: đọc ghi chú, bấm **Đồng ý, cập nhật**. Bot dừng vài phút; bấm F5 để xem dòng Tình trạng.
- **Quay lại bản trước**: khi sau cập nhật bot làm không như trước. Không mất dữ liệu, và máy không tự cài lại bản vừa rời. Nhớ nhắn Tri.
- **Tạm dừng tự cập nhật**: ví dụ trong tuần thi. Bật lại bằng **Bật lại tự cập nhật**.

![Trang Bảo trì](../images/dashboard-maintenance.png)

## Chuyển sang máy khác

Dữ liệu, khoá và phiên Zalo đều đi theo. Báo Tri trước, và chuẩn bị một USB. Chuyển lên máy chủ thì Tri làm.

**Trên máy cũ**

1. Trang **Bảo trì**, mở **Chuyển bot sang máy tính khác**. Đặt mật khẩu ít nhất 8 ký tự và ghi ra giấy: mất mật khẩu thì không mở được tệp. Gõ `CHUYEN MAY`, bấm **Chuyển máy**. Bot cũ dừng hẳn từ lúc này.
2. Bấm **Tải tệp chuyển máy về**, chép tệp `linglot-move-….lglbk` sang USB.
3. Bấm **Tắt hẳn bot trên máy này**, gõ `DA CHEP`, bấm lại nút đó.

Trang ghi "Bot trên máy này vẫn đang chạy" thì dừng lại, đừng cài máy mới, và nhắn Tri ngay.

**Trên máy mới**

1. [Chạy trình cài đặt](#chạy-trình-cài-đặt), bấm Enter bỏ qua mọi khoá. **Đừng quét mã QR.**
2. Trang **Bảo trì**, phần **Nhận dữ liệu từ máy cũ**: chọn tệp trong USB, bấm **Tải tệp chuyển máy lên**.
3. Mở **Khôi phục từ một bản sao lưu**, chọn tệp vừa tải lên, gõ mật khẩu và `KHOI PHUC`, bấm **Khôi phục**. Đừng bấm lại; khoảng 1 phút sau bấm **Mở lại Bảng điều khiển**.
4. Kiểm tra: Zalo đã kết nối, các khoá ghi "đã có", các tính năng đúng mức cũ, Vinh trả lời trong nhóm vận hành. Zalo cần đăng nhập lại thì quét mã QR một lần.

Máy mới chạy ổn vài ngày thì xoá tệp `.lglbk` trên USB và máy cũ. Máy cũ hỏng hẳn, hay khôi phục hai lần không được: nhắn Tri.
