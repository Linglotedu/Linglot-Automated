# Chuyển bot sang máy tính khác

*English: [Moving the bot to another computer](../guides/moving-computers.md)*

Dùng khi bot cần chạy trên máy mới, ví dụ máy cũ hỏng hay chậm. Dữ liệu, khóa và phiên đăng nhập Zalo đều đi theo. Cô tự làm được trên Bảng điều khiển; nên báo Tri trước để Tri theo dõi.

**Thứ tự rất quan trọng.** Bot cũ phải dừng hẳn rồi bot mới mới được chạy. Hai máy cùng đăng nhập một tài khoản Zalo thì Zalo có thể khóa tài khoản.

## Cần chuẩn bị

- Máy mới: Windows 10 (bản 2004 trở lên) hoặc Windows 11, có Internet, còn ít nhất 5 GB trống.
- Một USB.
- Một **mật khẩu chuyển máy** cô tự đặt, ít nhất 8 ký tự. Viết ra giấy: **mất mật khẩu thì không mở được tệp chuyển máy**.

## Bước 1: Tạo tệp chuyển máy (máy cũ)

1. Mở **Bảng điều khiển Linglot**, bấm **Bảo trì**, mở dòng **Chuyển bot sang máy tính khác**.
2. Gõ mật khẩu vào hai ô mật khẩu, gõ `CHUYEN MAY` vào ô xác nhận.
3. Bấm nút đỏ **Chuyển máy**. Trang báo "Đã tạo tệp chuyển máy. Bot đã dừng trên máy này."

Từ lúc này bot cũ **dừng hẳn** và không tự chạy lại, kể cả khi khởi động lại máy. Nếu trang báo chuyển không thành công thì bot cũ vẫn chạy bình thường: bấm **Báo lỗi cho Tri** rồi nhắn Tri.

## Bước 2: Lấy tệp ra (máy cũ)

1. Bấm **Tải tệp chuyển máy về**. Tệp `linglot-move-….lglbk` vào thư mục **Tải về**.
2. Chép tệp đó sang USB.
3. Quay lại trang, bấm **Tắt hẳn bot trên máy này**, gõ `DA CHEP` khi được hỏi, rồi bấm lại nút đó. Sau đó Bảng điều khiển máy cũ không mở được nữa: bình thường.

Lỡ đóng trang trước khi tải thì mở lại Bảng điều khiển bằng biểu tượng; trang tải tệp vẫn còn. Nếu trang ghi **"Bot trên máy này vẫn đang chạy"**: đừng khởi động lại máy, đừng cài ở máy mới; chụp màn hình và nhắn Tri ngay.

## Bước 3: Cài Linglot trên máy mới

Làm theo [Cài đặt](cai-dat.md), bước 1 đến bước 4, với hai khác biệt:

1. Ở bước "[3/9] Khoa bi mat...", **bấm Enter bỏ qua cả ba khóa**: khóa được chuyển từ máy cũ.
2. **Không quét mã QR Zalo**: phiên Zalo cũng được chuyển sang.

## Bước 4: Đưa dữ liệu vào máy mới

1. Cắm USB, mở **Bảng điều khiển Linglot** trên máy mới, bấm **Bảo trì**.
2. Ở phần **Nhận dữ liệu từ máy cũ**, chọn tệp `linglot-move-….lglbk` trong USB, bấm **Tải tệp chuyển máy lên** và chờ trang báo đã tải lên.
3. Mở dòng **Khôi phục từ một bản sao lưu**, chọn tệp `linglot-move-tai-len-…`, gõ mật khẩu chuyển máy, gõ `KHOI PHUC`, bấm nút đỏ **Khôi phục**.
4. Chờ, đừng bấm lại. Trang báo **Đã khôi phục** và bot tự khởi động lại; khoảng 1 phút sau bấm **Mở lại Bảng điều khiển**. Quá 10 phút vẫn không mở được thì khởi động lại máy một lần.

Báo "sai mật khẩu hoặc tệp hỏng": dữ liệu chưa bị đổi; chờ 1 phút, mở lại Bảng điều khiển, kiểm tra mật khẩu và làm lại bước 3. Báo "Đây không phải tệp chuyển máy…": cô chọn nhầm tệp.

## Bước 5: Kiểm tra trên máy mới

1. Trang **Trạng thái**: dòng Zalo là "đã kết nối". Nếu "cần đăng nhập lại", bấm **Zalo** và quét mã QR **một lần**.
2. Trang **Cài đặt**: các khóa "đã có"; nhóm điều hành, nhóm thử nghiệm và ban quản lý như ở máy cũ.
3. Trang **Tính năng**: các tính năng ở đúng mức như máy cũ.
4. Nhắn Vinh một câu trong nhóm điều hành để chắc Vinh trả lời.

## Sau khi chuyển xong

- Tri gỡ Linglot khỏi máy cũ khi chắc máy mới chạy ổn.
- Tệp `.lglbk` chứa toàn bộ dữ liệu (đã mã hóa). Máy mới chạy ổn vài ngày thì xóa tệp trên USB và trong thư mục Tải về của máy cũ.

**Máy cũ hỏng hẳn, không làm được bước 1.** Tri khôi phục một bản sao lưu thường trên máy mới. Bản đó không mang phiên Zalo sang; chỉ quét mã QR ở mục **Zalo** khi chắc bot ở máy cũ đã tắt hẳn.

**Khi nào nhắn Tri.** Tải lên hay khôi phục vẫn không được sau một lần làm lại; Zalo không đăng nhập được sau một lần quét; máy mới thiếu khóa hay sai nhóm.
