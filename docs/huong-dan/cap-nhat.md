# Cập nhật bot và quay lại bản trước

*English: [Updating, and going back to the previous version](../guides/updates.md)*

Khi Tri (hoặc một trợ lý lập trình) sửa bot, một **bản mới** được đưa lên trang GitHub của Linglot (GitHub là trang web nơi Tri cất mã nguồn và các bản của bot). Máy của cô **tự cập nhật** mỗi đêm lúc 03:00, nên thường cô không phải làm gì. Cô vẫn có thể cập nhật ngay bằng nút, và đọc ghi chú để biết bot vừa đổi gì.

## Tự cập nhật mỗi đêm

- Mỗi ngày lúc 03:00 (giờ Việt Nam), máy tự kiểm tra bản mới. Có bản mới thì máy cài theo đúng các bước như khi bấm **Cập nhật bây giờ** (xem bên dưới): sao lưu, thử, chuyển, theo dõi 5 phút, tự quay lại bản cũ nếu lỗi.
- Hôm nào bot đang gửi tin hàng loạt, hoặc đang có một lần cập nhật khác, máy để sang đêm hôm sau.
- Tri nhận một tin Telegram khi cập nhật xong, và một cảnh báo khi không thành công.
- Ở trang **Bảo trì**, phần **Cập nhật**, mục **Tự cập nhật** có nhãn xanh "Tự cập nhật: đang bật" và dòng "Mỗi ngày lúc 03:00 …". Muốn tạm dừng (ví dụ trong tuần thi), bấm **Tạm dừng tự cập nhật**; nhãn đổi thành "Tự cập nhật: đang tạm dừng". Bấm **Bật lại tự cập nhật** để bật lại.
- Muốn đổi giờ: mở **Cài đặt**, phần **Nâng cao**, dòng gập **Sửa cài đặt** rồi dòng gập **Tự cập nhật**, sửa dòng "Giờ tự cập nhật (giờ Việt Nam)" (ví dụ 04:00) rồi bấm **Lưu**. Chỉ đổi khi Tri đồng ý.

## Cập nhật ngay bằng nút

1. Bấm đúp biểu tượng **Cập nhật Linglot** trên màn hình nền. Trang **Bảo trì** mở ra.
2. Ở phần **Cập nhật**, đọc dòng dưới "Bản đang chạy":
   - "Tình trạng: Có bản mới 2026.12.21-60.": có bản mới, làm tiếp bước 3.
   - "Lần kiểm tra bản mới gần nhất: 14:05 21/12/2026 (25 phút trước). Lúc đó chưa có bản nào mới hơn bản 2026.12.20-57.": lúc kiểm tra thì chưa có bản mới. Thông tin này có thể đã cũ (máy chỉ hỏi GitHub tối đa 10 phút một lần): tải lại trang (bấm F5) sau vài phút, hoặc cứ bấm **Cập nhật bây giờ**, máy kiểm tra lại ngay và chỉ cài khi có bản mới hơn.
   - "Chưa có thông tin cập nhật.": bot đang hỏi GitHub. Đợi một phút rồi tải lại trang (bấm F5).
3. Bấm **Cập nhật bây giờ**.
4. Trang hỏi lại **"Cập nhật bây giờ?"**, có khung vàng "Bot sẽ dừng, cập nhật rồi khởi động lại." và phần **Ghi chú cập nhật**: mỗi dòng là một bản, ghi bot đã đổi gì bằng tiếng Việt, rồi tiếng Anh. Dưới đó trang ghi lần kiểm tra gần nhất là lúc nào; trang không khẳng định "bản mới nhất" từ thông tin cũ. Cô đọc qua.
5. Bấm **Đồng ý, cập nhật** (hoặc **Không, quay lại** nếu chưa muốn).
6. Trang báo "Đã yêu cầu cập nhật. Xem tình trạng ở mục Cập nhật."

Trong vài phút sau đó, cô bấm F5 để xem dòng Tình trạng đổi dần:

1. "Đang tải bản …"
2. "Đang kiểm tra bản …"
3. "Đang thử bản …"
4. "Đang chuyển sang bản …; bot tạm dừng vài phút". Lúc này Bảng điều khiển **không mở được** vài phút. Đó là bình thường, cô đợi rồi mở lại bằng biểu tượng.
5. "Đang theo dõi bản … trong 5 phút"
6. **"Đã cập nhật lên bản …"**: xong.

Trước khi chuyển, bot tự sao lưu dữ liệu. Sau khi chuyển, bot tự theo dõi 5 phút: nếu bản mới không chạy, bot **tự quay lại bản cũ** và giữ nguyên dữ liệu.

<!-- ảnh: trang Bảo trì (thêm khi cài trên máy thật, Task 33) -->

Nếu bấm tay, nên cập nhật vào lúc ít việc (không phải giờ gửi thông báo), vì bot dừng vài phút.

![Trang Bảo trì: Cập nhật, Sao lưu và khôi phục, Báo lỗi cho Tri](../images/dashboard-maintenance.png)

## Khi cập nhật không thành công

Dòng Tình trạng sẽ nói rõ, ví dụ:

- "Không kiểm tra được bản mới: không kết nối được với GitHub (kiểm tra mạng rồi thử lại)": máy mất mạng. Kiểm tra Internet rồi bấm lại.
- "Bản … không qua bước tự kiểm tra (mã …). Bot vẫn chạy bản …": bản mới có lỗi, bot vẫn chạy bản cũ. Không cần làm gì, nhắn Tri.
- "Bản … chạy không ổn (…); đã quay lại bản …. Dữ liệu được giữ nguyên.": bot đã tự quay lại. Tri cũng nhận tin báo động "Cập nhật không thành công, đã quay lại bản cũ".
- "Bản … đã được thử trên máy này và không chạy được; chờ bản sau.": bản lỗi đó sẽ không được cài lại. Đợi Tri ra bản sửa.

Chi tiết từng trường hợp ở [Khi có sự cố](su-co.md), mục 3.

## Quay lại bản trước

Dùng khi bot sau cập nhật chạy không như trước (trả lời sai, thiếu việc), dù bot không tự quay lại.

Trong 24 giờ đầu sau khi cập nhật, nếu một việc định kỳ của bot bị lỗi, trang Bảo trì hiện khung đỏ **"Sau lần cập nhật gần đây có lỗi"**, kèm "Việc cần làm: nếu bot chạy không ổn, bấm “Quay lại bản trước”, rồi báo Tri."

1. Mở **Bảo trì** (biểu tượng **Cập nhật Linglot**).
2. Ở phần **Cập nhật**, bấm **Quay lại bản trước**.
3. Trang hỏi **"Quay lại bản trước?"**: "Bot sẽ dừng, chạy lại bằng phiên bản cũ và khởi động lại.", kèm dòng "Bot sẽ quay lại từ bản … về bản …" cho biết bản sẽ về.
4. Bấm **Đồng ý, quay lại bản trước**.
5. Đợi vài phút, mở lại Bảng điều khiển. Dòng Tình trạng ghi "Đã quay lại bản …", và khung đỏ biến mất.
6. Nhắn Tri: bản nào lỗi, cô thấy gì.

Quay lại bản trước không làm mất dữ liệu. Chỉ bấm một lần: bấm lại sau khi đã quay lại xong, trang báo "Bot đã chạy bản …, nên không quay lại thêm." Nếu trên máy không còn bản cũ hơn, nút mờ đi và trang ghi "Không có bản cũ hơn trên máy để quay lại."

Sau khi quay lại, tự cập nhật lúc 03:00 bỏ qua bản vừa rời cho tới khi có bản mới hơn (bản sửa của Tri sẽ tự được cài). Muốn cài lại bản vừa rời, bấm **Cập nhật bây giờ**.

## Nếu thấy "Không nối được với trình cập nhật"

Dòng xám "Không nối được với trình cập nhật (bot đang chạy ở chế độ phát triển, không qua trình khởi chạy). Hai nút dưới chưa dùng được." nghĩa là bot đang chạy theo kiểu thử của Tri, không phải bản cài chính thức. Hai nút Cập nhật và Quay lại không dùng được. Nhắn Tri.

## Trang Bảo trì có gì

Từ trên xuống:

Đầu trang có ba nút nhảy nhanh tới **Cập nhật**, **Sao lưu và khôi phục** và **Báo lỗi cho Tri**. Từ trên xuống:

1. **Cập nhật**: bản đang chạy, lần kiểm tra bản mới gần nhất (hoặc tình trạng cập nhật), nút **Cập nhật bây giờ** và **Quay lại bản trước**, và mục **Tự cập nhật** (nhãn "đang bật" hoặc "đang tạm dừng", nút **Tạm dừng tự cập nhật** hoặc **Bật lại tự cập nhật**).
2. **Sao lưu và khôi phục**: nút **Sao lưu ngay**, bảng các bản sao lưu (Tệp, Lúc, Cỡ), dòng gập **Nhận dữ liệu từ máy cũ** (chỉ dùng khi chuyển máy) và dòng gập "Khôi phục từ một bản sao lưu". Bot tự sao lưu mỗi đêm lúc 02:30 và giữ 30 bản gần nhất.
3. **Báo lỗi cho Tri**: nút tạo gói nhật ký 3 ngày gần nhất và tình trạng máy, rồi nút **Tải gói báo lỗi về** để gửi Tri qua Zalo. Gói không có tin nhắn, khóa hay mật khẩu.
4. **Công việc bị tạm dừng**: việc định kỳ bot đã tạm dừng vì lỗi nhiều lần, kèm lý do và nút **Chạy lại** (xem [Khi có sự cố](su-co.md)). Bình thường ghi "Không có công việc nào bị tạm dừng."
5. **Lỗi và cảnh báo gần đây**: 20 cảnh báo mới nhất (Lúc, Mức, Nội dung). Mức là "Nghiêm trọng", "Chú ý" hoặc "Thông tin". Mỗi lần bấm **Gửi thử báo động** thành công cũng ghi một dòng "Thông tin".
6. **Chuyển máy**: phần gập "Chuyển bot sang máy tính khác" (xem [Chuyển máy](chuyen-may.md)).

Khôi phục thay toàn bộ dữ liệu hiện tại bằng một bản cũ, dữ liệu sau thời điểm đó sẽ mất. Cô chỉ làm khi Tri bảo. Trước khi khôi phục, bot tự lưu dữ liệu hiện tại thành tệp `linglot-truoc-khoi-phuc-….tar.gz` trong bảng sao lưu; nếu chọn nhầm bản, cô khôi phục lại tệp đó theo cùng cách. Sau khi khôi phục, bot bỏ mọi tin chưa gửi và không chạy bù việc đã qua giờ, để không gửi trùng; một cảnh báo "Đã khôi phục từ bản sao lưu" cho biết đã bỏ bao nhiêu tin.
