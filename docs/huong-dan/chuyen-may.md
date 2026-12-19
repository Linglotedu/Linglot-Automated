# Chuyển bot sang máy tính khác

*English: [Moving the bot to another computer](../guides/moving-computers.md)*

Dùng khi cô muốn bot chạy trên một máy tính mới, ví dụ máy cũ hỏng hay chậm. Mọi dữ liệu, khóa và phiên đăng nhập Zalo đều đi theo, nên ở máy mới thường không phải nhập lại khóa.

Cô tự làm được cả việc này trên Bảng điều khiển: tải tệp chuyển máy về ở máy cũ, chép sang USB, rồi tải tệp lên ở máy mới. Nên báo Tri trước khi bắt đầu để Tri theo dõi.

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
6. Ô **Gõ chữ CHUYEN MAY (hoặc MOVE) để xác nhận**: gõ `CHUYEN MAY` (hoặc `MOVE`).
7. Bấm nút đỏ **Chuyển máy**.
8. Trang báo "Đã tạo tệp chuyển máy. Bot đã dừng trên máy này." và hiện trang **Đã tạo tệp chuyển máy**.

Từ lúc này bot trên máy cũ **dừng hẳn**: không nhận, không gửi tin, và không tự chạy lại, kể cả khi khởi động lại máy. Bảng điều khiển trên máy cũ chỉ còn trang này, để cô lấy tệp.

Nếu trang báo lỗi:

- "Chưa gõ đúng chữ xác nhận CHUYEN MAY (hoặc MOVE) nên chưa chuyển.": gõ lại đúng chữ.
- "Hai lần nhập mật khẩu không giống nhau.": gõ lại hai ô mật khẩu.
- "Chuyển máy không thành công. Bấm “Báo lỗi cho Tri”.": bot cũ vẫn chạy bình thường; bấm **Báo lỗi cho Tri** rồi nhắn Tri.

## Bước 2: Lấy tệp ra (máy cũ, cô làm)

1. Trên trang **Đã tạo tệp chuyển máy**, bấm **Tải tệp chuyển máy về**. Trình duyệt lưu tệp tên dạng `linglot-move-….lglbk` vào thư mục **Tải về** (Downloads). Trang ghi sẵn tên và cỡ tệp.
2. Cắm USB, mở thư mục **Tải về**, chép tệp `linglot-move-….lglbk` sang USB.
3. Khi đã chép xong, quay lại trang và bấm **Tắt hẳn bot trên máy này**. Trang hỏi **"Đã chép tệp chuyển máy sang USB chưa?"**: gõ `DA CHEP` (hoặc `COPIED`) rồi bấm **Tắt hẳn bot trên máy này** lần nữa. Trang báo "Đang tắt hẳn bot trên máy này". Từ lúc đó Bảng điều khiển trên máy cũ không mở được nữa, đó là bình thường.

Nút này không làm gì khi tệp chưa được tải về hết: trang báo "Chưa tải tệp chuyển máy về…" (hoặc "Tệp chuyển máy đang tải về…"); cô tải tệp về trước.

Nếu lỡ đóng trang trước khi tải: mở lại Bảng điều khiển bằng biểu tượng, trang vẫn là **Đã tạo tệp chuyển máy** cho tới khi cô bấm **Tắt hẳn bot trên máy này**. Nếu máy cũ đã khởi động lại trước khi tải, cô vẫn mở được Bảng điều khiển: trang hiện **Đã tạo tệp chuyển máy** để tải tệp (bot cũ vẫn không chạy). Tệp đã được mã hóa bằng mật khẩu chuyển máy.

Nếu trang ghi **"Bot trên máy này vẫn đang chạy"**: đừng khởi động lại máy và đừng cài bot ở máy mới; chụp màn hình và nhắn Tri ngay.

## Bước 3: Cài Linglot trên máy mới (cô làm)

Làm theo [Cài đặt](cai-dat.md), bước 1 đến bước 4, với hai khác biệt:

1. Ở bước "[3/9] Khoa bi mat...", cô **bấm Enter để bỏ qua cả ba khóa**: khóa sẽ được chuyển từ máy cũ.
2. **Không quét mã QR Zalo** trên máy mới. Phiên đăng nhập Zalo cũng được chuyển sang.

## Bước 4: Đưa dữ liệu vào máy mới (cô làm)

1. Cắm USB vào máy mới. Mở **Bảng điều khiển Linglot** trên máy mới, bấm **Bảo trì**.
2. Ở phần **Nhận dữ liệu từ máy cũ (làm trên máy mới)**, ô **Tệp chuyển máy**: bấm chọn tệp, tìm tệp `linglot-move-….lglbk` trong USB.
3. Bấm **Tải tệp chuyển máy lên**. Dòng dưới nút ghi "Đang tải lên, đừng đóng trang…". Xong thì trang tự tải lại và báo "Đã tải tệp chuyển máy lên (…)".
4. Bấm dòng **Khôi phục từ một bản sao lưu** để mở ra.
5. Ô **Bản sao lưu**: chọn tệp `linglot-move-tai-len-…` (tệp vừa tải lên).
6. Ô **Mật khẩu của bản sao lưu (nếu có)**: gõ mật khẩu chuyển máy.
7. Ô **Gõ chữ KHOI PHUC (hoặc RESTORE) để xác nhận**: gõ `KHOI PHUC` (hoặc `RESTORE`).
8. Bấm nút đỏ **Khôi phục**.
9. Nút đổi thành mờ và ghi "Đang làm, đừng đóng trang và đừng bấm lại." Cô chờ, không bấm lại.
10. Trang báo **Đã khôi phục** và tên tệp giữ dữ liệu ngay trước đó. Bot tự khởi động lại; chờ khoảng 1 phút rồi bấm **Mở lại Bảng điều khiển**. Trong lúc đó Bảng điều khiển ghi "Bot đang khởi động lại", đó là bình thường. Nếu sau 10 phút Bảng điều khiển vẫn không mở được, khởi động lại máy tính một lần.

Nếu trang báo **Khôi phục không thành công** ("sai mật khẩu hoặc tệp hỏng. Dữ liệu hiện tại chưa bị đổi."), cô chờ khoảng 1 phút, bấm **Mở lại Bảng điều khiển**, kiểm tra lại mật khẩu rồi làm lại từ bước 4 của phần này. Nếu quên gõ mật khẩu, trang báo "Chưa khôi phục: tệp này cần mật khẩu…" ngay, bot không dừng; cô gõ mật khẩu rồi bấm lại.

Nếu bước 3 báo "Đây không phải tệp chuyển máy của Linglot (tệp .lglbk)…", cô đã chọn nhầm tệp: chọn lại đúng tệp `linglot-move-….lglbk`.

## Bước 5: Kiểm tra trên máy mới

1. Mở **Trạng thái**. Dòng **Zalo** nên là "Zalo: đã kết nối".
2. Nếu Zalo ghi "cần đăng nhập lại": bấm **Zalo** và quét mã QR **một lần** (Zalo đôi khi coi máy mới là thiết bị lạ). Không có mã thì bấm **Đăng nhập lại**.
3. Mở **Cài đặt**: các khóa ghi "đã có"; nhóm điều khiển, nhóm thử nghiệm và ban quản lý vẫn như ở máy cũ.
4. Mở **Tính năng**: các tính năng vẫn ở đúng mức như ở máy cũ.
5. Gõ `Trạng thái` trong nhóm điều hành để chắc bot trả lời (nếu "Phòng điều khiển" đang ở mức tự động).

Ba biểu tượng trên màn hình nền của máy mới (Bảng điều khiển, Cập nhật, Báo lỗi) do trình cài đặt máy mới tạo, dùng bình thường.

## Sau khi chuyển xong

- Máy cũ: bot đã dừng. Tri sẽ gỡ Linglot khỏi máy cũ khi chắc máy mới chạy ổn.
- Tệp `.lglbk` trên USB và trong thư mục Tải về của máy cũ chứa toàn bộ dữ liệu, đã mã hóa bằng mật khẩu của cô. Sau khi máy mới chạy ổn vài ngày, cô xóa tệp trên USB và trong thư mục Tải về.

**Nếu máy cũ không làm được bước 1.** Khi máy cũ hỏng hẳn, Tri có thể khôi phục một bản sao lưu thường (không phải tệp chuyển máy) trên máy mới. Bản đó không mang phiên Zalo sang: trang báo "Phiên Zalo không được mang sang", để hai máy không cùng chạy một tài khoản Zalo. Chỉ quét mã QR ở mục **Zalo** sau khi chắc bot ở máy cũ đã tắt hẳn (máy cũ tắt nguồn hoặc đã gỡ).

**Khi nào nhắn Tri.** Khi trang ở máy cũ báo "Không tìm thấy tệp chuyển máy"; khi tải tệp lên hay khôi phục vẫn không được sau một lần làm lại; khi Zalo không đăng nhập được sau một lần quét; khi máy mới thiếu khóa hay sai nhóm.
