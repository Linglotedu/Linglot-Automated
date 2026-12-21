# Cài đặt Linglot trên máy tính

*English: [Installing Linglot on a computer](../guides/installation.md)*

Hướng dẫn này giúp cô cài bot Linglot lên một máy tính Windows. Cô làm lần lượt từng bước. Mỗi bước có tên nút đúng như trên màn hình.

Cả việc cài mất khoảng 15 đến 30 phút. Nếu bị dừng giữa chừng, cô cứ chạy lại từ đầu: trình cài đặt làm lại được nhiều lần, dữ liệu cũ vẫn giữ nguyên.

## Cài đặt nhanh

### Trên máy tính Windows

1. Chạy trình cài đặt (bước 1 đến 4 bên dưới). Khoá nào chưa có thì bấm Enter bỏ qua.
2. Bảng điều khiển tự mở ở trang **Thiết lập ban đầu**, bốn bước theo thứ tự:
   1. **Đăng nhập Zalo**: quét mã QR hiện ngay trên trang bằng Zalo của tài khoản Linglot.
   2. **Chọn nhóm điều khiển** (bắt buộc) và nhóm thử nghiệm (không bắt buộc), bấm “Lưu nhóm”. Lần chọn đầu không cần gõ THAY DOI. Rồi đánh dấu ai là ban quản lý, bấm **Lưu ban quản lý**.
   3. **Báo động qua Telegram** (không bắt buộc): dán hai mã Tri gửi, bấm **Lưu và gửi thử**; hoặc bấm **Bỏ qua bước này**.
   4. **Hoàn tất**: đặt mật khẩu Bảng điều khiển nếu muốn mở từ máy khác (không bắt buộc), rồi bấm **Mở trang Trạng thái**.
3. Xong. Muốn xem lại các bước, vào **Cài đặt**, bấm **Mở lại “Thiết lập ban đầu”**.

Mật khẩu: có mật khẩu rồi thì mở Bảng điều khiển ở trình duyệt bất kỳ đến được máy, gõ mật khẩu để đăng nhập (giữ 30 ngày). Biểu tượng trên màn hình nền vẫn mở được không cần mật khẩu, nhưng chỉ trên chính máy đó. Quên mật khẩu: trên chính máy chạy bot, bấm **Quên mật khẩu?** trên trang đăng nhập (trang này không mở được từ máy khác); Tri chạy lệnh admin reset-password trên máy đó để lấy mã một lần, dùng trong 15 phút. Trên máy chủ, xem phần dưới.

### Trên máy chủ (Docker)

Phần này cho Tri hoặc người quản trị máy chủ. Trên máy chủ Linux có Docker, trong thư mục mã nguồn:

```
cp docker-compose.yml /srv/linglot/ && cd /srv/linglot
LINGLOT_ADMIN_PASSWORD='một-mật-khẩu-dài' docker compose up -d --build
```

- Mọi dữ liệu (cơ sở dữ liệu, cấu hình, khoá, phiên Zalo, nhật ký, sao lưu) nằm trong ổ `/data` của container.
- Bảng điều khiển chỉ mở ra mạng khi đã có mật khẩu; chưa có thì chỉ mở trong máy và có báo động. Mật khẩu từ biến `LINGLOT_ADMIN_PASSWORD` chỉ dùng lần đầu (xoá biến đi sau đó), hoặc đặt bằng `docker compose exec -it linglot node /app/bot.mjs admin set-password` (gõ hai lần, không hiện chữ; hoặc đưa hai dòng qua stdin, không bao giờ để mật khẩu trên dòng lệnh). Quên mật khẩu trên máy chủ: chạy lại lệnh này.
- Mặc định cổng 47800 chỉ mở cho chính máy chủ (127.0.0.1). Muốn vào từ xa, đặt một reverse proxy có HTTPS (Caddy, nginx) phía trước, ghi tên miền vào `LINGLOT_ADMIN_HOSTS` và địa chỉ proxy vào `LINGLOT_TRUSTED_PROXIES`.
- Khoá bí mật được mã hoá bằng khoá trong `/data/config/secrets.key` (tự tạo), hoặc bằng biến `LINGLOT_SECRETS_KEY` để khoá không nằm trong ổ dữ liệu (mất biến này là mất các khoá đã lưu).
- Cập nhật: lấy mã mới (`git pull`), rồi `docker compose build` và `docker compose up -d`. Nút cập nhật trên trang Bảo trì không dùng trong Docker.
- Rồi mở Bảng điều khiển, đăng nhập và làm trang **Thiết lập ban đầu** như trên máy Windows.

## Cần chuẩn bị

- Một máy tính chạy Windows 10 (bản 2004 trở lên) hoặc Windows 11, có Internet, ổ đĩa còn trống ít nhất 5 GB.
- Máy cắm điện và để chạy suốt ngày đêm. Trình cài đặt sẽ tắt chế độ ngủ khi cắm điện.
- Tài khoản Windows của cô có quyền quản trị. Khi Windows hỏi "Có cho phép ứng dụng này thay đổi thiết bị không?", cô bấm **Có** là được.
- Điện thoại đang đăng nhập Zalo của tài khoản Linglot (để quét mã QR ở cuối).
- Ba "khóa" Tri gửi cho cô qua Zalo, mỗi khóa một tin nhắn riêng. Khóa giống như một mật khẩu riêng để bot dùng một dịch vụ. Telegram là một ứng dụng nhắn tin giống Zalo; bot dùng nó để báo Tri khi có sự cố.
  1. **Khóa AI Gemini**: để bot dùng trí tuệ nhân tạo (AI) của Google. Trông như một dãy khoảng 40 đến 55 chữ và số liền nhau, bắt đầu bằng `AIza` hoặc `AQ.`.
  2. **Mã bot Telegram**: để bot gửi tin báo động qua Telegram. Trông như một dãy số, dấu hai chấm, rồi một dãy chữ và số dài, ví dụ `1234567890:AAE…`.
  3. **Mã cuộc trò chuyện Telegram**: cho biết tin báo động gửi tới ai (thường là Tri). Chỉ là một dãy số, ví dụ `123456789`.

  Đây là những ví dụ hình dạng, không phải khóa thật. Cô chép nguyên văn từ tin Tri gửi, không thêm dấu cách.

  Thiếu khóa nào thì lúc cài cô cứ bấm Enter để bỏ qua, nhập sau cũng được (xem bước 6).

GitHub là trang web nơi Tri cất mã nguồn và các bản Linglot. Cô không cần tài khoản GitHub hay "token GitHub" (token là một loại khóa để vào trang riêng tư): bản Linglot nằm ở trang công khai, ai cũng tải được.

## Bước 1: Tải bộ cài

1. Mở trình duyệt, vào trang https://github.com/linglotedu/Linglot-Automated/releases/latest
2. Ở phần **Assets** (tệp đính kèm), bấm vào **Linglot-CaiDat.zip** để tải về.
3. Mở thư mục **Downloads** (Tải xuống), bấm chuột phải vào **Linglot-CaiDat.zip**, chọn **Properties** (Thuộc tính). Nếu ở dưới cùng có ô **Unblock** (Bỏ chặn), cô đánh dấu vào ô đó rồi bấm **OK**. Không có ô này thì bỏ qua.
4. Bấm chuột phải vào **Linglot-CaiDat.zip**, chọn **Extract All…** (Giải nén tất cả…), rồi bấm **Extract** (Giải nén).

Phải giải nén cả thư mục. Nếu bấm thẳng vào tệp bên trong tệp zip, trình cài đặt sẽ báo: "Hay giai nen (Extract All) toan bo tep Linglot-CaiDat.zip roi bam dup lai…" (kèm một dòng tiếng Anh). Khi đó cô làm lại bước 4.

## Bước 2: Chạy trình cài đặt

1. Mở thư mục vừa giải nén. Bấm đúp vào tệp **Cai dat Linglot.cmd**.
2. Windows có thể hiện khung màu xanh **"Windows protected your PC"** (bản tiếng Việt: **"Windows đã bảo vệ PC của bạn"**). Đây là cảnh báo chung cho chương trình mới tải về, không phải virus. Cô bấm dòng chữ **More info** (Thông tin thêm), rồi bấm nút **Run anyway** (Vẫn chạy).
3. Windows hỏi có cho phép thay đổi thiết bị không: bấm **Có** (Yes).
4. Một cửa sổ nền đen hiện ra và chạy lần lượt 9 bước, từ "[1/9] Kiem tra may..." đến "[9/9] Cho bot khoi dong va tao bieu tuong tren man hinh nen...". Chữ trong cửa sổ đen viết tiếng Việt không dấu (cửa sổ đen cũ của Windows không vẽ được dấu), kèm tiếng Anh. Cô để yên cho nó chạy. Khi cài lại trên máy đã có Linglot, cửa sổ ghi "DUNG DONG CUA SO NAY": bot tạm dừng trong lúc chép tệp, cô đợi tới khi cửa sổ báo xong. Lỡ đóng thì bot vẫn tự chạy lại sau vài phút.

Nếu cửa sổ thứ hai hiện ra và ghi "Trinh cai dat dang chay o mot cua so khac", cô đóng cửa sổ thứ hai đó và dùng cửa sổ đầu.

Nếu lỡ bấm **Không** ở câu hỏi quyền, cửa sổ sẽ báo "Can quyen quan tri (Administrator) de cai dat Linglot...". Cô bấm đúp lại tệp và chọn **Có**.

## Bước 3: Nhập ba khóa

Ở bước "[3/9] Khoa bi mat...", cửa sổ hỏi lần lượt:

```
  Khoa AI Gemini / Gemini AI key
  (Enter de bo qua / Enter to skip; chu khong hien khi go / nothing shows as you type):
  Ma bot Telegram (de bao dong khi bot ngung) / Telegram bot token (for alerts when the bot stops)
  (Enter de bo qua / Enter to skip; chu khong hien khi go / nothing shows as you type):
  Ma cuoc tro chuyen Telegram nhan bao dong / Telegram chat ID that receives the alerts
  (Enter de bo qua / Enter to skip; chu khong hien khi go / nothing shows as you type):
  Duong dan kiem tra tu xa (healthchecks.io), khong bat buoc / Remote check URL (healthchecks.io), optional
  (Enter de bo qua / Enter to skip; chu khong hien khi go / nothing shows as you type):
```

"Enter để bỏ qua" = bấm Enter để bỏ trống; "chữ không hiện khi gõ" = khi dán khóa, màn hình không hiện gì.

1. Chép khóa (bôi đen rồi bấm Ctrl+C) từ tin nhắn Tri gửi.
2. Bấm chuột phải vào cửa sổ đen để dán (hoặc bấm Ctrl+V). **Chữ sẽ không hiện ra**: đó là để giữ bí mật, không phải lỗi.
3. Bấm Enter. Cửa sổ báo "Da luu. / Saved."
4. Làm tương tự với hai khóa còn lại. Khóa nào chưa có thì bấm Enter để bỏ qua: cửa sổ ghi "Bo qua: chua luu khoa nay. / Skipped: this key was not saved."

Nếu dán nhầm khóa vào ô khác (ví dụ mã bot Telegram vào ô khóa Gemini), cửa sổ báo "Gia tri nay giong ma bot Telegram, khong phai khoa AI Gemini. Chua luu." (kèm một dòng tiếng Anh) rồi hỏi lại ô đó. Cô dán đúng khóa là được; khóa sai không bị lưu.

Ô thứ tư, **đường dẫn kiểm tra từ xa**, không bắt buộc: chỉ nhập nếu Tri gửi cho cô một đường dẫn bắt đầu bằng `https://hc-ping.com/`. Không có thì bấm Enter.

Khóa được cất mã hóa trên máy, không ai đọc lại được, kể cả trên Bảng điều khiển.

### Kiểm tra từ xa là gì

Khi máy tính tắt, ngủ, mất mạng hay dịch vụ Linglot bị tắt, chính bot không thể báo ai được. Kiểm tra từ xa lo việc đó: cứ 5 phút, khi bot chạy bình thường, máy gửi một tín hiệu "còn sống" tới dịch vụ healthchecks.io. Nếu tín hiệu ngừng (máy tắt, bot dừng, hoặc Zalo mất kết nối quá 20 phút), chính healthchecks.io báo cho Tri. Tri tự đặt việc báo này (qua e-mail hay Telegram) trên trang healthchecks.io; cô không cần làm gì thêm. Đường dẫn là bí mật như các khóa khác: nhập ở bước này hoặc ở Bảng điều khiển, mục **Cài đặt**, dòng "Đường dẫn kiểm tra từ xa (healthchecks.io)". Khi lưu, bot gửi thử một tín hiệu và báo kết quả.

Nếu cài lại trên máy đã có Linglot, cửa sổ ghi "da co, Enter de giu nguyen": bấm Enter là giữ khóa cũ.

## Bước 4: Chờ cài xong

Trình cài đặt tự tải bản Linglot mới nhất, kiểm tra, chép vào `C:\Linglot`, cài dịch vụ chạy nền và tạo ba biểu tượng trên màn hình nền:

- **Bảng điều khiển Linglot**: trang để xem và điều khiển bot.
- **Cập nhật Linglot**: mở thẳng phần cập nhật.
- **Báo lỗi cho Tri**: mở thẳng nút gửi báo lỗi.

Ngay trước dòng cuối, trình cài đặt gửi một tin thử tới Telegram của Tri bằng hai khóa Telegram và ghi kết quả: "Đã gửi một tin thử tới Telegram…" là ổn. Nếu thấy "CHƯA gửi được tin thử tới Telegram…", khóa Telegram bị sai: báo Tri, rồi nhập lại hai khóa ở Bảng điều khiển, mục **Cài đặt**, và bấm **Gửi thử báo động**. Cửa sổ cũng liệt kê các khóa còn thiếu và việc gì sẽ không chạy khi thiếu chúng.

Ở bước 9, cửa sổ ghi "Dang cho bot khoi dong..." và đợi tới vài phút. Nếu bot không chạy được, cửa sổ ghi "Bot khong khoi dong duoc. Ly do:" kèm lý do, rồi "Cai dat chua xong." Cô chụp màn hình gửi Tri. Nếu cửa sổ ghi "Da cai tep va dich vu, nhung bot chua tra loi", cô đợi vài phút rồi bấm đúp "Bảng điều khiển Linglot"; trang vẫn không mở thì chụp màn hình gửi Tri.

Khi thấy dòng **"Cai dat xong."**, cửa sổ ghi tiếp "Viec tiep theo: dang nhap Zalo cho bot...". Bảng điều khiển thường tự mở trong trình duyệt. Cô bấm một phím bất kỳ để đóng cửa sổ đen.

Nếu cửa sổ ghi **"Cai dat chua xong."**, cô đọc lý do ở hai dòng ngay sau đó (tiếng Việt, rồi tiếng Anh). Thường gặp:

- "May chua vao duoc Internet...": kiểm tra mạng rồi chạy lại.
- "O dia chi con ... GB trong; can it nhat 5 GB.": dọn bớt tệp rồi chạy lại.
- "Can Windows 10 ban 2004...": cập nhật Windows trước.

Cô có thể chạy lại tệp cài đặt bất cứ lúc nào. Nếu vẫn lỗi, chụp màn hình cửa sổ đen gửi Tri.

## Bước 5: Đăng nhập Zalo cho bot

Trình cài đặt không đăng nhập Zalo. Cô làm trên Bảng điều khiển. Trang mặc định hiện **Song ngữ**: mỗi chữ tiếng Việt có tiếng Anh nhỏ, màu xám ở dưới; muốn chỉ một thứ tiếng, bấm **Tiếng Việt** hoặc **English** ở góc trên bên phải.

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
- Khung đỏ "Mất kết nối Zalo" kèm lý do bằng tiếng Việt, ví dụ "Mất kết nối với Zalo; bot đang tự kết nối lại.": cô chờ vài phút: bot tự thử lại, trong lúc đó trang không có nút. Nếu dòng Zalo vẫn đỏ khi trang đã hiện nút **Đăng nhập lại** (sau khoảng 20 phút không kết nối được, hoặc đã bị chiếm), bấm nút đó. Bot thử phiên đăng nhập đã lưu trước; chỉ khi không được mới hiện mã QR để quét.

Lưu ý quan trọng:

- Chỉ quét **một lần**. Đừng quét đi quét lại nhiều lần trong ngày: Zalo có thể nghi ngờ và khóa tài khoản.
- Không đăng nhập tài khoản Linglot trên Zalo máy tính (Zalo PC) hay Zalo Web ở máy khác cùng lúc. Hai nơi giành nhau một tài khoản thì bot sẽ tự dừng để giữ an toàn cho tài khoản (xem [Sự cố](su-co.md), mục 2). Zalo trên điện thoại vẫn dùng bình thường.
- Nếu trang ghi "Mã QR đã hết hạn nhiều lần mà chưa ai quét, nên bot ngừng tạo mã mới.", cô bấm nút **Đăng nhập lại** ngay dưới khung đó: trang hiện mã QR mới sau vài giây. Mỗi lần bot tạo mã QR mới (kể cả khi tự tạo lúc khởi động) đều được đếm: tối đa 1 lần mỗi 2 phút và 5 lần mỗi giờ, kể cả khi khởi động lại máy (để Zalo không chặn). Khi vừa tạo mã QR, dưới nút ghi "Nếu cần mã QR mới, bot vừa tạo mã gần đây nên phải chờ tới …"; nếu bot phải chờ, trang ghi "Bot vừa đăng nhập nhiều lần nên chờ tới … mới tạo mã QR mới". Vẫn không được thì nhắn Tri.

![Trang Zalo khi bot đã đăng nhập](../images/dashboard-zalo.png)

## Bước 6: Chọn nhóm và người

Sau khi Zalo đã đăng nhập, cô bấm nút **Cài đặt** trên thanh menu. Đầu trang có ba nút để nhảy tới ba phần: **Khoá**, **Nhóm và người**, **Nâng cao**. Từ trên xuống:

1. **Khoá và mật khẩu**: trước hết là bốn khoá cần cho mọi máy (khoá AI Gemini, hai khoá Telegram, đường dẫn kiểm tra từ xa). Mỗi khoá một dòng, ghi "đã có" (kèm lúc đặt) hoặc "chưa có". Để nhập khóa còn thiếu: dán vào ô, bấm **Lưu khoá** (hoặc **Thay khoá** nếu đã có). Ô luôn để trống sau khi lưu, đó là bình thường. Các khoá còn lại (khoá AI dự phòng, e-mail, Google, GitHub, mật khẩu sao lưu ngoài máy) nằm trong dòng gập "Khoá khác (không bắt buộc)": cô không mở, chỉ dùng khi Tri bảo. Nếu một khoá trong đó không đọc được, dòng gập tự mở và ghi "có khoá không đọc được".
2. **Nhóm và người**:
   1. **Nhóm điều khiển và nhóm thử nghiệm**:
      1. Ở ô **Nhóm điều khiển**, chọn nhóm Zalo ban quản lý dùng để ra lệnh cho bot (trong tin nhắn của bot gọi là "nhóm điều hành"). Mỗi nhóm hiện kèm số thành viên và loại nhóm bot nhận ra, ví dụ "Testing ground (3 thành viên, nhóm thử nghiệm)". Nhóm lớp chính, nhóm riêng của học viên và nhóm 1-1 không có trong danh sách: những nhóm có phụ huynh, học viên không bao giờ chọn được ở đây.
      2. Ở ô **Nhóm thử nghiệm**, chọn nhóm "Testing ground".
      3. Gõ chữ `THAY DOI` (hoặc `CHANGE`) vào ô xác nhận, rồi bấm **Lưu hai nhóm**. Trang báo tên hai nhóm đã chọn và số thành viên, ví dụ "Đã lưu: nhóm điều khiển “Điều hành” (3 thành viên), nhóm thử nghiệm “Testing ground” (3 thành viên). Có hiệu lực ngay." Cô xem lại tên: chọn nhầm thì chọn lại và lưu lần nữa.
   2. **Người và vai trò**: danh sách thành viên nhóm điều khiển. Ở trong nhóm không tự cho ai quyền gì: cô đánh dấu ô **là ban quản lý** cho những người được ra lệnh và duyệt tin, rồi bấm **Lưu vai trò**. Khi chưa ai được đánh dấu, trang ghi "Chưa ai là ban quản lý…". Người có quyền mà không ở nhóm điều khiển (đã rời nhóm, hay sau khi đổi nhóm) vẫn hiện ở cuối bảng, ghi "không còn trong nhóm điều khiển": bỏ dấu rồi bấm **Lưu vai trò** để lấy lại quyền. Đổi sang nhóm điều khiển khác thì trang nêu tên những người như vậy.
   3. **Quản trị viên**: chỉ xem, ghi tên từng người kèm mã Zalo nhỏ bên cạnh ("chưa biết tên" khi bot chưa thấy người đó nhắn tin).
3. **Nâng cao**: các dòng gập **Sửa cài đặt** (mọi cài đặt của bot, mỗi nhóm một dòng gập), **Cài đặt đã chỉnh riêng** (lúc mới cài là 0) và lịch sử thay đổi. Lúc cài đặt cô không cần sửa gì ở đây; hỏi Tri trước khi đổi. Cách sửa ở [Sử dụng hằng ngày](su-dung.md).

<!-- ảnh: trang Cài đặt (thêm khi cài trên máy thật, Task 33) -->

Danh sách nhóm lấy từ Zalo, nên phải đăng nhập Zalo trước. Nếu trang ghi "Chưa lấy được danh sách nhóm từ Zalo (có thể chưa đăng nhập)…", cô làm lại bước 5.

![Trang Cài đặt: Khoá, Nhóm và người, Nâng cao](../images/dashboard-settings.png)

## Bước 7: Kiểm tra lần cuối

1. Bấm nút **Trạng thái**.
2. Dòng đậm trên cùng nên là "Mọi thứ đang chạy tốt." hoặc "Mọi thứ chạy, có … điều cần chú ý."
3. Dòng "Zalo: đã kết nối" có dấu ✔.

Lúc mới cài, dòng "Sao lưu: chưa có bản nào" có dấu ⚠ là bình thường: bot tự sao lưu lúc 02:30 đêm nay. Muốn có ngay, vào **Bảo trì** bấm **Sao lưu ngay**.

Các tính năng chỉ gửi cho ban quản lý ("Phòng điều khiển", "Sổ nhóm Zalo", "Bảo trì tự động") bắt đầu ở mức **tự động**, nên bot trả lời lệnh trong nhóm điều hành ngay. Tính năng gửi cho phụ huynh, học viên hay nhân viên bắt đầu ở mức **nháp**: bot chỉ soạn nháp, chưa gửi gì cho họ. Cho chạy thật tất cả cùng lúc: nhắn "Vinh bắt đầu đi", xem [Cho Vinh chạy thật](bat-dau-chay-that.md).

## Các hướng dẫn khác

- [Dùng hằng ngày](su-dung.md)
- [Cập nhật và quay lại bản trước](cap-nhat.md)
- [Khi có sự cố](su-co.md)
- [Nhờ sửa hoặc thêm tính năng cho bot](yeu-cau-tinh-nang.md)
- [Chuyển bot sang máy khác](chuyen-may.md)

---

> **Dành cho Tri (cô bỏ qua phần này)**
>
> Thay vì gõ ba khóa, có thể đọc khóa từ một tệp `.env`: mở Command Prompt trong thư mục đã giải nén và chạy
> `"Cai dat Linglot.cmd" --import-keys keys.env`. Tên được đọc: `GEMINI_API_KEY` hoặc `AI_GEMINI_KEY`,
> `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`; tên khác bị bỏ qua. Trình cài đặt nhắc xóa tệp đó ngay sau khi
> cài (cả trong Thùng rác). Tùy chọn khác: `--github-token` (chỉ cho bản riêng tư), `--reset-untrusted-root`.
