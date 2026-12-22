# Cài đặt Linglot trên máy tính

*English: [Installing Linglot on a computer](../guides/installation.md)*

Hướng dẫn này giúp cô cài bot Linglot lên một máy tính Windows, từng bước một, với tên nút đúng như trên màn hình. Cả việc cài mất khoảng 15 đến 30 phút. Bị dừng giữa chừng thì cô cứ chạy lại từ đầu: cài lại bao nhiêu lần cũng được, dữ liệu cũ vẫn giữ nguyên.

## Cài đặt nhanh

1. Chạy trình cài đặt (bước 1 đến 4 bên dưới). Khoá nào chưa có thì bấm Enter bỏ qua.
2. Bảng điều khiển tự mở ở trang **Thiết lập ban đầu**, bốn bước theo thứ tự:
   1. **Đăng nhập Zalo**: quét mã QR trên trang bằng Zalo của tài khoản Linglot.
   2. **Chọn nhóm điều khiển** (bắt buộc) và nhóm thử nghiệm (không bắt buộc), bấm “Lưu nhóm”, rồi đánh dấu ai là ban quản lý và bấm **Lưu ban quản lý**.
   3. **Báo động qua Telegram** (không bắt buộc): dán hai mã Tri gửi, bấm **Lưu và gửi thử**; hoặc bấm **Bỏ qua bước này**.
   4. **Hoàn tất**: đặt mật khẩu nếu muốn mở Bảng điều khiển từ máy khác, rồi bấm **Mở trang Trạng thái**.
3. Xong. Muốn xem lại các bước: vào **Cài đặt**, bấm **Mở lại “Thiết lập ban đầu”**.

Có mật khẩu rồi thì mở Bảng điều khiển ở trình duyệt nào đến được máy cũng được (đăng nhập giữ 30 ngày). Biểu tượng trên màn hình nền vẫn mở không cần mật khẩu, nhưng chỉ trên chính máy đó. Quên mật khẩu: trên chính máy chạy bot, bấm **Quên mật khẩu?** ở trang đăng nhập; Tri lấy cho cô một mã dùng một lần (15 phút).

### Trên máy chủ (Docker)

Phần này cho Tri hoặc người quản trị máy chủ. Trên máy Linux có Docker, trong thư mục mã nguồn:

```
cp docker-compose.yml /srv/linglot/ && cd /srv/linglot
LINGLOT_ADMIN_PASSWORD='một-mật-khẩu-dài' docker compose up -d --build
```

- Mọi dữ liệu nằm trong ổ `/data` của container. Khoá bí mật được mã hoá bằng `/data/config/secrets.key` (tự tạo) hoặc biến `LINGLOT_SECRETS_KEY` (mất biến này là mất các khoá đã lưu).
- Bảng điều khiển chỉ mở ra mạng khi đã có mật khẩu. `LINGLOT_ADMIN_PASSWORD` chỉ dùng lần đầu; đặt hoặc đặt lại bằng `docker compose exec -it linglot node /app/bot.mjs admin set-password`.
- Cổng 47800 chỉ mở cho chính máy chủ. Muốn vào từ xa: đặt reverse proxy có HTTPS phía trước, ghi tên miền vào `LINGLOT_ADMIN_HOSTS` và địa chỉ proxy vào `LINGLOT_TRUSTED_PROXIES`.
- Cập nhật: `git pull`, `docker compose build`, `docker compose up -d` (nút cập nhật trên trang Bảo trì không dùng trong Docker).
- Rồi mở Bảng điều khiển, đăng nhập và làm trang **Thiết lập ban đầu** như trên.

## Cần chuẩn bị

- Máy Windows 10 (bản 2004 trở lên) hoặc Windows 11, có Internet, ổ đĩa còn ít nhất 5 GB, cắm điện và để chạy suốt ngày đêm (trình cài đặt tắt chế độ ngủ khi cắm điện).
- Tài khoản Windows có quyền quản trị. Windows hỏi "Có cho phép ứng dụng này thay đổi thiết bị không?" thì bấm **Có**.
- Điện thoại đang đăng nhập Zalo của tài khoản Linglot, để quét mã QR.
- Ba khoá Tri gửi qua Zalo, mỗi khoá một tin. Khoá giống mật khẩu riêng để bot dùng một dịch vụ:
  1. **Khoá AI Gemini**: để bot dùng AI. Một dãy khoảng 40 đến 55 chữ và số, bắt đầu bằng `AIza` hoặc `AQ.`.
  2. **Mã bot Telegram**: để bot báo Tri khi có sự cố. Dạng `1234567890:AAE…`.
  3. **Mã cuộc trò chuyện Telegram**: báo động gửi tới ai. Chỉ là một dãy số.

  Chép nguyên văn từ tin Tri gửi. Thiếu khoá nào thì cứ bấm Enter bỏ qua, nhập sau ở Bảng điều khiển cũng được (bước 6).

Cô không cần tài khoản GitHub: bản Linglot ở trang công khai, ai cũng tải được.

## Bước 1: Tải bộ cài

1. Vào trang https://github.com/linglotedu/Linglot-Automated/releases/latest
2. Ở phần **Assets**, bấm **Linglot-CaiDat.zip** để tải về.
3. Trong thư mục **Downloads**, bấm chuột phải vào tệp, chọn **Properties**. Có ô **Unblock** ở dưới thì đánh dấu rồi bấm **OK**.
4. Bấm chuột phải vào tệp, chọn **Extract All…**, rồi bấm **Extract**.

Phải giải nén cả thư mục. Nếu mở thẳng tệp bên trong zip, trình cài đặt sẽ nhắc giải nén: cô làm lại bước 4.

## Bước 2: Chạy trình cài đặt

1. Trong thư mục vừa giải nén, bấm đúp **Cai dat Linglot.cmd**.
2. Nếu hiện khung xanh **"Windows protected your PC"** ("Windows đã bảo vệ PC của bạn"): đây là cảnh báo chung, không phải virus. Bấm **More info**, rồi **Run anyway**.
3. Windows hỏi quyền thay đổi thiết bị: bấm **Có**. Lỡ bấm **Không** thì bấm đúp lại tệp và chọn **Có**.
4. Cửa sổ đen chạy lần lượt 9 bước, chữ tiếng Việt không dấu kèm tiếng Anh. Cô để yên cho nó chạy. Khi cài lại, cửa sổ ghi "DUNG DONG CUA SO NAY": đợi tới khi báo xong (lỡ đóng thì bot vẫn tự chạy lại sau vài phút).

Có cửa sổ thứ hai ghi "Trinh cai dat dang chay o mot cua so khac" thì đóng nó, dùng cửa sổ đầu.

## Bước 3: Nhập ba khóa

Ở bước "[3/9] Khoa bi mat...", cửa sổ hỏi lần lượt khoá AI Gemini, mã bot Telegram, mã cuộc trò chuyện Telegram và đường dẫn kiểm tra từ xa (không bắt buộc).

1. Chép khoá từ tin Tri gửi (Ctrl+C).
2. Bấm chuột phải vào cửa sổ đen để dán (hoặc Ctrl+V). **Chữ không hiện ra**: để giữ bí mật, không phải lỗi.
3. Bấm Enter. Cửa sổ báo "Da luu. / Saved." Khoá chưa có thì bấm Enter bỏ qua.

Dán nhầm khoá vào ô khác thì cửa sổ báo và hỏi lại ô đó; khoá sai không bị lưu. Khi cài lại, cửa sổ ghi "da co, Enter de giu nguyen": bấm Enter là giữ khoá cũ. Khoá được cất mã hoá trên máy, không ai đọc lại được.

### Kiểm tra từ xa là gì

Khi máy tắt, mất mạng hay bot dừng, chính bot không báo được ai. Nếu Tri gửi cô một đường dẫn bắt đầu bằng `https://hc-ping.com/`, cô nhập vào ô thứ tư (hoặc sau này ở mục **Cài đặt**): cứ 5 phút máy gửi một tín hiệu "còn sống"; tín hiệu ngừng thì dịch vụ đó tự báo Tri. Không có đường dẫn thì bấm Enter.

## Bước 4: Chờ cài xong

Trình cài đặt tải bản mới nhất, kiểm tra, chép vào `C:\Linglot`, cài dịch vụ chạy nền và tạo ba biểu tượng trên màn hình nền: **Bảng điều khiển Linglot**, **Cập nhật Linglot** và **Báo lỗi cho Tri**. Nó cũng gửi một tin thử tới Telegram của Tri; nếu báo "CHƯA gửi được tin thử tới Telegram…" thì khoá Telegram sai: báo Tri, rồi nhập lại ở mục **Cài đặt** và bấm **Gửi thử báo động**.

- Thấy **"Cai dat xong."**: Bảng điều khiển thường tự mở. Bấm một phím để đóng cửa sổ đen.
- Thấy **"Cai dat chua xong."**: đọc lý do ở hai dòng ngay sau (thường là chưa có mạng, ổ đĩa thiếu chỗ, hay Windows quá cũ), sửa rồi chạy lại.
- Thấy "Da cai tep va dich vu, nhung bot chua tra loi": đợi vài phút rồi mở **Bảng điều khiển Linglot**.

Vẫn lỗi thì chụp màn hình cửa sổ đen gửi Tri.

## Bước 5: Đăng nhập Zalo cho bot

Trang mặc định hiện **Song ngữ** (tiếng Anh nhỏ, màu xám dưới tiếng Việt); muốn một thứ tiếng thì bấm **Tiếng Việt** hoặc **English** ở góc trên bên phải.

1. Mở **Bảng điều khiển Linglot** (nếu chưa tự mở), bấm **Zalo** trên thanh menu.
2. Trang hiện khung đỏ **"Cần quét mã QR"** và một mã QR. Đang ghi "Đang chờ mã QR từ Zalo" thì đợi vài giây.
3. Trên điện thoại, mở Zalo của tài khoản Linglot, bấm biểu tượng quét mã QR, quét mã trên màn hình rồi xác nhận.
4. Trang đổi sang khung xanh **"Đã đăng nhập"**.

Nếu trang ghi **"Mất kết nối Zalo"**: chờ vài phút, bot tự kết nối lại. Khi trang hiện nút **Đăng nhập lại** thì bấm nút đó; bot thử phiên cũ trước, không được mới hiện mã QR.

Lưu ý quan trọng:

- Chỉ quét **một lần**. Quét đi quét lại trong ngày, Zalo có thể khoá tài khoản. Vì vậy bot chỉ tạo mã QR mới tối đa 1 lần mỗi 2 phút và 5 lần mỗi giờ; trang ghi phải chờ tới mấy giờ.
- Không đăng nhập tài khoản Linglot trên Zalo PC hay Zalo Web ở máy khác cùng lúc: hai nơi giành nhau thì bot tự dừng (xem [Sự cố](su-co.md), mục 2). Zalo trên điện thoại vẫn dùng bình thường.

![Trang Zalo khi bot đã đăng nhập](../images/dashboard-zalo.png)

## Bước 6: Chọn nhóm và người

Bấm **Cài đặt** trên thanh menu. Trang có ba phần:

1. **Khoá và mật khẩu**: bốn khoá cần cho mọi máy, mỗi khoá ghi "đã có" hoặc "chưa có". Dán khoá còn thiếu vào ô, bấm **Lưu khoá** (ô để trống sau khi lưu là bình thường). Dòng gập "Khoá khác (không bắt buộc)" chỉ dùng khi Tri bảo.
2. **Nhóm và người**:
   1. Ở ô **Nhóm điều khiển**, chọn nhóm Zalo ban quản lý dùng để ra lệnh cho bot (trong tin của bot gọi là "nhóm điều hành"); ở ô **Nhóm thử nghiệm**, chọn nhóm dùng để thử. Nhóm có phụ huynh, học viên không bao giờ hiện ở đây. Gõ `THAY DOI` vào ô xác nhận, bấm **Lưu hai nhóm**, rồi xem lại tên nhóm trang báo.
   2. **Người và vai trò**: đánh dấu **là ban quản lý** cho những người được ra lệnh và duyệt tin, bấm **Lưu vai trò**. Ở trong nhóm không tự cho ai quyền gì.
   3. **Quản trị viên**: chỉ xem.
3. **Nâng cao**: mọi cài đặt của bot. Lúc cài không cần sửa gì ở đây; cách sửa ở [Sử dụng hằng ngày](su-dung.md).

Danh sách nhóm lấy từ Zalo, nên phải đăng nhập Zalo trước (bước 5).

![Trang Cài đặt: Khoá, Nhóm và người, Nâng cao](../images/dashboard-settings.png)

## Bước 7: Kiểm tra lần cuối

1. Bấm **Trạng thái**. Dòng đậm trên cùng nên là "Mọi thứ đang chạy tốt." hoặc "Mọi thứ chạy, có … điều cần chú ý."
2. Dòng "Zalo: đã kết nối" có dấu ✔.

Mới cài thì "Sao lưu: chưa có bản nào" có dấu ⚠ là bình thường: bot tự sao lưu lúc 02:30 đêm nay (hoặc bấm **Sao lưu ngay** ở **Bảo trì**).

Bot trả lời lệnh trong nhóm điều hành ngay. Những việc gửi cho phụ huynh, học viên hay thầy cô mới chỉ ở mức **nháp**: bot soạn nháp, chưa gửi. Cho chạy thật: xem [Cho Vinh chạy thật](bat-dau-chay-that.md).

## Các hướng dẫn khác

- [Dùng hằng ngày](su-dung.md)
- [Cập nhật và quay lại bản trước](cap-nhat.md)
- [Khi có sự cố](su-co.md)
- [Nhờ sửa hoặc thêm tính năng cho bot](yeu-cau-tinh-nang.md)
- [Chuyển bot sang máy khác](chuyen-may.md)

---

> **Dành cho Tri (cô bỏ qua phần này)**
>
> Đọc khoá từ tệp thay vì gõ: `"Cai dat Linglot.cmd" --import-keys keys.env` (tên `GEMINI_API_KEY` hoặc `AI_GEMINI_KEY`,
> `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`; xoá tệp ngay sau khi cài). Tuỳ chọn khác: `--github-token`, `--reset-untrusted-root`.
