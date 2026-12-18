# Cài đặt Linglot trên máy tính

Hướng dẫn này giúp cô cài bot Linglot lên một máy tính Windows. Cô làm lần lượt từng bước. Mỗi bước có tên nút đúng như trên màn hình.

Cả việc cài mất khoảng 15 đến 30 phút. Nếu bị dừng giữa chừng, cô cứ chạy lại từ đầu: trình cài đặt làm lại được nhiều lần, dữ liệu cũ vẫn giữ nguyên.

## Cần chuẩn bị

- Một máy tính chạy Windows 10 (bản 2004 trở lên) hoặc Windows 11, có Internet, ổ đĩa còn trống ít nhất 5 GB.
- Máy cắm điện và để chạy suốt ngày đêm. Trình cài đặt sẽ tắt chế độ ngủ khi cắm điện.
- Tài khoản Windows của cô có quyền quản trị. Khi Windows hỏi "Có cho phép ứng dụng này thay đổi thiết bị không?", cô bấm **Có** là được.
- Điện thoại đang đăng nhập Zalo của tài khoản Linglot (để quét mã QR ở cuối).
- Ba "khóa" Tri gửi cho cô. Khóa giống như một mật khẩu riêng để bot dùng một dịch vụ:
  1. **Khóa AI Gemini**: để bot dùng trí tuệ nhân tạo (AI) của Google.
  2. **Mã bot Telegram**: để bot gửi tin báo động qua Telegram khi có sự cố.
  3. **Mã cuộc trò chuyện Telegram**: cho biết tin báo động gửi tới ai (thường là Tri).

  Thiếu khóa nào thì lúc cài cô cứ bấm Enter để bỏ qua, nhập sau cũng được (xem bước 6).

Cô không cần tài khoản GitHub hay "token GitHub": bộ cài tải bot từ trang công khai.

## Bước 1: Tải bộ cài

1. Mở trình duyệt, vào trang https://github.com/thaitri2005/Linglot-Automated/releases/latest
2. Ở phần **Assets** (tệp đính kèm), bấm vào **Linglot-CaiDat.zip** để tải về.
3. Mở thư mục **Downloads** (Tải xuống), bấm chuột phải vào **Linglot-CaiDat.zip**, chọn **Properties** (Thuộc tính). Nếu ở dưới cùng có ô **Unblock** (Bỏ chặn), cô đánh dấu vào ô đó rồi bấm **OK**. Không có ô này thì bỏ qua.
4. Bấm chuột phải vào **Linglot-CaiDat.zip**, chọn **Extract All…** (Giải nén tất cả…), rồi bấm **Extract** (Giải nén).

Phải giải nén cả thư mục. Nếu bấm thẳng vào tệp bên trong tệp zip, trình cài đặt sẽ báo: "Hay giai nen (Extract All) toan bo tep Linglot-CaiDat.zip roi bam dup lai…". Khi đó cô làm lại bước 4.

## Bước 2: Chạy trình cài đặt

1. Mở thư mục vừa giải nén. Bấm đúp vào tệp **Cai dat Linglot.cmd**.
2. Windows có thể hiện khung màu xanh **"Windows protected your PC"** (bản tiếng Việt: **"Windows đã bảo vệ PC của bạn"**). Đây là cảnh báo chung cho chương trình mới tải về, không phải virus. Cô bấm dòng chữ **More info** (Thông tin thêm), rồi bấm nút **Run anyway** (Vẫn chạy).
3. Windows hỏi có cho phép thay đổi thiết bị không: bấm **Có** (Yes).
4. Một cửa sổ nền đen hiện ra và chạy lần lượt 9 bước, từ "[1/9] Kiểm tra máy…" đến "[9/9] Tạo biểu tượng trên màn hình nền…". Cô để yên cho nó chạy.

Nếu lỡ bấm **Không** ở câu hỏi quyền, cửa sổ sẽ báo "Cần quyền quản trị (Administrator) để cài đặt Linglot…". Cô bấm đúp lại tệp và chọn **Có**.

## Bước 3: Nhập ba khóa

Ở bước "[3/9] Khoá bí mật…", cửa sổ hỏi lần lượt:

```
  Khoá AI Gemini (Enter để bỏ qua):
  Mã bot Telegram (để báo động khi bot ngừng) (Enter để bỏ qua):
  Mã cuộc trò chuyện Telegram nhận báo động (Enter để bỏ qua):
```

1. Chép khóa (bôi đen rồi bấm Ctrl+C) từ tin nhắn Tri gửi.
2. Bấm chuột phải vào cửa sổ đen để dán (hoặc bấm Ctrl+V). **Chữ sẽ không hiện ra**: đó là để giữ bí mật, không phải lỗi.
3. Bấm Enter. Cửa sổ báo "Đã lưu."
4. Làm tương tự với hai khóa còn lại. Khóa nào chưa có thì bấm Enter để bỏ qua.

Khóa được cất mã hóa trên máy, không ai đọc lại được, kể cả trên Bảng điều khiển.

Nếu cài lại trên máy đã có Linglot, cửa sổ ghi "đã có, Enter để giữ nguyên": bấm Enter là giữ khóa cũ.

(Dành cho Tri: thay vì gõ, có thể chạy `"Cai dat Linglot.cmd" --import-keys keys.env` để đọc khóa từ một tệp `.env`. Xóa tệp đó ngay sau khi cài.)

## Bước 4: Chờ cài xong

Trình cài đặt tự tải bản Linglot mới nhất, kiểm tra, chép vào `C:\Linglot`, cài dịch vụ chạy nền và tạo ba biểu tượng trên màn hình nền:

- **Bảng điều khiển Linglot**: trang để xem và điều khiển bot.
- **Cập nhật Linglot**: mở thẳng phần cập nhật.
- **Báo lỗi cho Tri**: mở thẳng nút gửi báo lỗi.

Khi thấy dòng **"Cài đặt xong."**, cửa sổ ghi tiếp "Việc tiếp theo: đăng nhập Zalo cho bot…". Bảng điều khiển thường tự mở trong trình duyệt. Cô bấm một phím bất kỳ để đóng cửa sổ đen.

Nếu cửa sổ ghi **"Cài đặt chưa xong: …"**, cô đọc lý do ngay sau đó. Thường gặp:

- "Máy chưa vào được Internet…": kiểm tra mạng rồi chạy lại.
- "Ổ đĩa chỉ còn … GB trống; cần ít nhất 5 GB.": dọn bớt tệp rồi chạy lại.
- "Cần Windows 10 bản 2004…": cập nhật Windows trước.

Cô có thể chạy lại tệp cài đặt bất cứ lúc nào. Nếu vẫn lỗi, chụp màn hình cửa sổ đen gửi Tri.

## Bước 5: Đăng nhập Zalo cho bot

Trình cài đặt không đăng nhập Zalo. Cô làm trên Bảng điều khiển:

1. Bấm đúp biểu tượng **Bảng điều khiển Linglot** trên màn hình nền (nếu trang chưa tự mở).
2. Bấm nút **Zalo** ở thanh menu trên cùng.
3. Trang hiện khung đỏ **"Cần quét mã QR"**, ba bước hướng dẫn và một mã QR lớn. Nếu trang ghi "Đang chờ mã QR từ Zalo", cô đợi vài giây: trang tự tải lại mỗi 5 giây.
4. Trên điện thoại, mở Zalo của tài khoản Linglot, bấm biểu tượng quét mã QR (trong ô tìm kiếm hoặc mục Cá nhân).
5. Quét mã trên màn hình, rồi bấm xác nhận đăng nhập trên điện thoại.
6. Đợi vài giây. Trang đổi sang khung xanh **"Đã đăng nhập"**, ghi "Không cần quét mã QR."

<!-- ảnh: trang Zalo (thêm khi cài trên máy thật, Task 33) -->

Trang Zalo có thể ở một trong ba dạng:

- Khung xanh "Đã đăng nhập": xong, không phải làm gì.
- Khung đỏ "Cần quét mã QR" kèm mã: quét như trên. Mã hết hạn thì trang tự đổi mã mới.
- Khung đỏ "Mất kết nối Zalo": bot đang tự nối lại, cô chờ vài phút.

Lưu ý quan trọng:

- Chỉ quét **một lần**. Đừng quét đi quét lại nhiều lần trong ngày: Zalo có thể nghi ngờ và khóa tài khoản.
- Không đăng nhập tài khoản Linglot trên Zalo máy tính (Zalo PC) hay Zalo Web ở máy khác cùng lúc. Hai nơi giành nhau một tài khoản thì bot sẽ tự dừng để giữ an toàn cho tài khoản (xem [Sự cố](su-co.md), mục 2). Zalo trên điện thoại vẫn dùng bình thường.
- Nếu trang ghi "Mã QR hết hạn nhiều lần, mở Bảng điều khiển để thử lại" mà không hiện mã mới, cô khởi động lại máy tính một lần rồi mở lại mục Zalo. Vẫn không được thì nhắn Tri.

## Bước 6: Chọn nhóm và người

Sau khi Zalo đã đăng nhập, cô bấm nút **Cài đặt** trên thanh menu. Trang này có bốn phần, từ trên xuống:

1. **Khoá và mật khẩu**: mỗi khóa một ô, ghi "đã có (đặt lúc …)" hoặc "chưa có". Để nhập khóa còn thiếu: dán vào ô, bấm **Lưu khoá** (hoặc **Thay khoá** nếu đã có). Ô luôn để trống sau khi lưu, đó là bình thường. Dòng "Token GitHub chỉ đọc (để tự cập nhật)" cô để trống: không cần.
2. **Cài đặt đã chỉnh riêng**: lúc mới cài ghi "Chưa chỉnh gì riêng: mọi cài đặt đang theo mặc định."
3. **Nhóm điều khiển và nhóm thử nghiệm**:
   1. Ở ô **Nhóm điều khiển**, chọn nhóm Zalo ban quản lý dùng để ra lệnh cho bot (trong tin nhắn của bot gọi là "nhóm điều hành").
   2. Ở ô **Nhóm thử nghiệm**, chọn nhóm "Linglot – Thử nghiệm".
   3. Bấm **Lưu hai nhóm**. Trang báo "Đã lưu. Nhóm điều khiển có hiệu lực ngay; nhóm thử nghiệm có hiệu lực sau khi khởi động lại bot."
   4. Khởi động lại máy tính một lần để nhóm thử nghiệm có hiệu lực.
4. **Người và vai trò**: danh sách thành viên nhóm điều khiển. Đánh dấu ô **là ban quản lý** cho những người được duyệt tin, rồi bấm **Lưu vai trò**. Lần đầu bot nhận ra nhóm điều khiển, mọi thành viên lúc đó đều tự được làm ban quản lý một lần; ai vào nhóm sau thì cô đánh dấu ở đây.

<!-- ảnh: trang Cài đặt (thêm khi cài trên máy thật, Task 33) -->

Danh sách nhóm lấy từ Zalo, nên phải đăng nhập Zalo trước. Nếu trang ghi "Chưa lấy được danh sách nhóm từ Zalo (có thể chưa đăng nhập)…", cô làm lại bước 5.

## Bước 7: Kiểm tra lần cuối

1. Bấm nút **Trạng thái**.
2. Dòng đậm trên cùng nên là "Mọi thứ đang chạy tốt." hoặc "Mọi thứ chạy, có … điều cần chú ý."
3. Dòng "Zalo: đã kết nối" có dấu ✔.

Lúc mới cài, dòng "Sao lưu: chưa có bản nào" có dấu ⚠ là bình thường: bot tự sao lưu lúc 02:30 đêm nay. Muốn có ngay, vào **Bảo trì** bấm **Sao lưu ngay**.

Các tính năng mới cài đều ở mức **nháp**: bot chỉ soạn nháp, chưa nói gì trong Zalo. Cách xem nháp và bật dần lên có trong [Dùng hằng ngày](su-dung.md).

## Các hướng dẫn khác

- [Dùng hằng ngày](su-dung.md)
- [Cập nhật và quay lại bản trước](cap-nhat.md)
- [Khi có sự cố](su-co.md)
- [Nhờ sửa hoặc thêm tính năng cho bot](yeu-cau-tinh-nang.md)
- [Chuyển bot sang máy khác](chuyen-may.md)
