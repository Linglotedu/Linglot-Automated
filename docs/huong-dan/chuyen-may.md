# Chuyển bot sang máy tính khác

Dùng khi cô muốn bot chạy trên một máy tính mới, ví dụ máy cũ hỏng hay chậm. Mọi dữ liệu, khóa và phiên đăng nhập Zalo đều đi theo, nên ở máy mới thường không phải nhập lại khóa.

Việc này có phần cô làm trên Bảng điều khiển và phần **Tri làm**: lấy tệp ra khỏi máy cũ và chép vào máy mới cần quyền quản trị đặc biệt. Cô hẹn Tri trước khi bắt đầu.

**Thứ tự rất quan trọng.** Bot cũ phải dừng hẳn rồi bot mới mới được chạy. Hai máy cùng đăng nhập một tài khoản Zalo thì Zalo có thể khóa tài khoản.

## Cần chuẩn bị

- Máy mới: Windows 10 (bản 2004 trở lên) hoặc Windows 11, có Internet, ổ đĩa còn ít nhất 5 GB.
- Một USB, hoặc cách chép tệp từ máy cũ sang máy mới.
- Một **mật khẩu chuyển máy** cô tự đặt, ít nhất 8 ký tự. Viết ra giấy và giữ cẩn thận: **mất mật khẩu thì không mở được tệp chuyển máy**.

## Bước 1: Tạo tệp chuyển máy (máy cũ, cô làm)

1. Trên máy cũ, mở **Bảng điều khiển Linglot**, bấm **Bảo trì**.
2. Ở phần **Chuyển máy**, bấm dòng **Chuyển bot sang máy tính khác** để mở ra.
3. Đọc dòng đỏ: bot sẽ tạo một tệp mã hóa chứa mọi dữ liệu và khóa, rồi dừng và không chạy lại trên máy này.
4. Ô **Mật khẩu cho tệp chuyển máy (ít nhất 8 ký tự)**: gõ mật khẩu.
5. Ô **Nhập lại mật khẩu**: gõ lại đúng mật khẩu đó.
6. Ô **Gõ chữ CHUYEN MAY để xác nhận**: gõ `CHUYEN MAY`.
7. Bấm nút đỏ **Chuyển máy**.
8. Trang báo "Đã tạo tệp chuyển máy: … Bot sẽ dừng trên máy này." Cô chụp màn hình dòng này: nó ghi chỗ để tệp.

Từ lúc này bot trên máy cũ **dừng hẳn**, không tự chạy lại, kể cả khi khởi động lại máy. Bảng điều khiển trên máy cũ cũng không mở được nữa. Đó là bình thường.

Nếu trang báo lỗi:

- "Chưa gõ đúng chữ xác nhận CHUYEN MAY nên chưa chuyển.": gõ lại đúng chữ.
- "Hai lần nhập mật khẩu không giống nhau.": gõ lại hai ô mật khẩu.
- "Chuyển máy không thành công. Bấm “Báo lỗi cho Tri”.": bot cũ vẫn chạy bình thường; bấm **Báo lỗi cho Tri** rồi nhắn Tri.

## Bước 2: Lấy tệp ra (Tri làm)

Tệp tên dạng `linglot-move-….lglbk`, nằm trong thư mục `C:\Linglot\data\backups` của máy cũ. Thư mục này được khóa để bảo vệ dữ liệu học sinh, nên Tri chép tệp ra USB bằng quyền quản trị. Cô gửi Tri ảnh chụp ở bước 1.

## Bước 3: Cài Linglot trên máy mới (cô làm)

Làm theo [Cài đặt](cai-dat.md), bước 1 đến bước 4, với hai khác biệt:

1. Ở bước "[3/9] Khoá bí mật…", cô **bấm Enter để bỏ qua cả ba khóa**: khóa sẽ được chuyển từ máy cũ.
2. **Không quét mã QR Zalo** trên máy mới. Phiên đăng nhập Zalo cũng được chuyển sang.

## Bước 4: Đưa dữ liệu vào máy mới

1. **Tri** chép tệp `linglot-move-….lglbk` vào thư mục `C:\Linglot\data\backups` của máy mới (cần quyền quản trị).
2. **Cô** mở **Bảng điều khiển Linglot** trên máy mới, bấm **Bảo trì**.
3. Bấm dòng **Khôi phục từ một bản sao lưu** để mở ra.
4. Ô **Bản sao lưu**: chọn tệp `linglot-move-…`.
5. Ô **Mật khẩu của bản sao lưu (nếu có)**: gõ mật khẩu chuyển máy.
6. Ô **Gõ chữ KHOI PHUC để xác nhận**: gõ `KHOI PHUC`.
7. Bấm nút đỏ **Khôi phục**.
8. Trang báo "Đã khôi phục. Nếu bot chưa tự chạy lại, khởi động lại bot." Bot tự khởi động lại trong vài phút. Nếu sau 10 phút Bảng điều khiển vẫn không mở được, khởi động lại máy tính một lần.

Nếu trang báo "Khôi phục không thành công (sai mật khẩu hoặc tệp hỏng). Dữ liệu hiện tại chưa bị đổi.", cô kiểm tra lại mật khẩu rồi làm lại từ bước 3 của phần này.

## Bước 5: Kiểm tra trên máy mới

1. Mở **Trạng thái**. Dòng **Zalo** nên là "Zalo: đã kết nối".
2. Nếu Zalo ghi "cần đăng nhập lại": bấm **Zalo** và quét mã QR **một lần** (Zalo đôi khi coi máy mới là thiết bị lạ).
3. Mở **Cài đặt**: các khóa ghi "đã có"; nhóm điều khiển, nhóm thử nghiệm và ban quản lý vẫn như ở máy cũ.
4. Mở **Tính năng**: các tính năng vẫn ở đúng mức như ở máy cũ.
5. Gõ `Trạng thái` trong nhóm điều hành để chắc bot trả lời (nếu "Phòng điều khiển" đang ở mức tự động).

Ba biểu tượng trên màn hình nền của máy mới (Bảng điều khiển, Cập nhật, Báo lỗi) do trình cài đặt máy mới tạo, dùng bình thường.

## Sau khi chuyển xong

- Máy cũ: bot đã dừng. Tri sẽ gỡ Linglot khỏi máy cũ khi chắc máy mới chạy ổn.
- Tệp `.lglbk` trên USB chứa toàn bộ dữ liệu, đã mã hóa bằng mật khẩu của cô. Sau khi máy mới chạy ổn vài ngày, Tri xóa tệp trên USB.

**Khi nào nhắn Tri.** Ở bước 2 và bước 4 (Tri làm); khi Zalo không đăng nhập được sau một lần quét; khi máy mới thiếu khóa hay sai nhóm.
