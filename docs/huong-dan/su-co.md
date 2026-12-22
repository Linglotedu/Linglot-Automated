# Khi có sự cố

*English: [When something goes wrong](../guides/troubleshooting.md)*

Sáu sự cố bot đã biết cách xử lý. Mỗi sự cố: cô thấy gì, nghĩa là gì, cô làm gì, khi nào nhắn Tri.

Sự cố được báo ở hai nơi: Bảng điều khiển (trang **Trạng thái**, ô vàng ⚠ hoặc đỏ ✖; trang **Bảo trì**, phần "Lỗi và cảnh báo gần đây") và tin Telegram gửi Tri (🔴 nghiêm trọng, 🟠 cần chú ý).

**Báo lỗi cho Tri.** Với mọi sự cố, bấm đúp biểu tượng **Báo lỗi cho Tri** trên màn hình nền rồi bấm nút **Báo lỗi cho Tri**. Bot gói nhật ký 3 ngày và tình trạng máy (không có tin nhắn, khóa hay mật khẩu). Nếu trang báo đã gửi qua e-mail là xong; nếu không, bấm **Tải gói báo lỗi về** và gửi tệp `linglot-bao-loi-….zip` (trong thư mục Tải về) cho Tri qua Zalo, kèm ảnh chụp trang Trạng thái.

## 1. Bot không chạy, Bảng điều khiển không mở được

**Cô thấy gì.** Trình duyệt báo không truy cập được trang; hoặc ô đỏ **"Bot cần được xem"**, ô vàng **"Bot đang khởi động"**; có thể có tin 🔴 **"Bot Linglot liên tục bị lỗi"**.

**Nghĩa là gì.** Bot đang dừng, khởi động lại hoặc cập nhật. Khi bot ngừng, máy tự chạy lại bot sau vài giây đến vài phút. "Liên tục bị lỗi" là bot đã ngừng nhiều lần trong 30 phút; nếu vừa cập nhật, bot tự quay lại bản trước.

**Cô làm gì.**

1. Kiểm tra máy đang bật, không ngủ.
2. Đợi 5 phút rồi mở lại bằng biểu tượng (đừng gõ địa chỉ). Quá 10 phút vẫn "đang khởi động" thì nhắn Tri.
3. Vẫn không mở được: khởi động lại máy **một lần**. Bot tự chạy khi máy bật.
4. Có ô đỏ "Bot cần được xem": bấm **Báo lỗi cho Tri**.

**Khi nào nhắn Tri.** Khởi động lại máy mà vẫn không mở được; có tin "liên tục bị lỗi"; có ô đỏ "Bot cần được xem".

## 2. Zalo bị đăng xuất hoặc bị chiếm

**Cô thấy gì.** Ô đỏ **"Zalo: cần đăng nhập lại"** hoặc **"Zalo: mất kết nối"**; hoặc tin 🔴 **"Zalo của bot đã dừng: tài khoản đang được dùng ở nơi khác"** hay **"Không kết nối được Zalo"**.

**Nghĩa là gì.**

- "Đang được dùng ở nơi khác": có người đăng nhập tài khoản Linglot trên Zalo máy tính hoặc Zalo Web ở chỗ khác. Bot tự dừng, không giành lại, vì giành qua giành lại thì Zalo có thể khóa tài khoản. Tin chờ vẫn nằm trong hàng đợi.
- "Cần đăng nhập lại": phiên đăng nhập hết hạn, cần quét mã QR.
- "Mất kết nối" đơn thuần: thường do mạng chập chờn, bot tự nối lại (thử mỗi 20 phút bằng phiên đã lưu). Quá 20 phút thì Tri nhận tin báo.

**Cô làm gì.**

1. Nếu bị dùng ở nơi khác: đăng xuất tài khoản Linglot ở nơi đó (Zalo PC, Zalo Web trên máy khác).
2. Mở **Bảng điều khiển**, bấm **Zalo**. Nếu có nút **Đăng nhập lại** thì bấm. Bot thử phiên đã lưu trước; chỉ khi không được mới hiện mã QR.
3. Quét mã QR **một lần** bằng Zalo trên điện thoại của tài khoản Linglot, bấm xác nhận. Trang chuyển sang "Đã đăng nhập" là xong.
4. Bấm rồi vẫn không được thì dùng nút **Quét mã QR mới**.

Không có nút **Đăng nhập lại** nghĩa là bot đang tự nối lại hoặc mã QR đang hiện: cô chờ hoặc quét mã đó. Nếu trang báo "Chưa có mạng", kiểm tra Internet. **Đừng** bấm, quét mã hay khởi động lại máy nhiều lần liền: mã QR bị giới hạn 1 lần mỗi 2 phút và 5 lần mỗi ngày, bấm nhiều thì Zalo có thể chặn.

**Khi nào nhắn Tri.** Bị chiếm lần thứ hai trong ngày; làm các bước trên mà Zalo vẫn đỏ; có tin "Không kết nối được Zalo".

## 3. Cập nhật không thành công và bot đã quay lại bản cũ

**Cô thấy gì.** Tin 🔴 **"Cập nhật không thành công, đã quay lại bản cũ"**, hoặc khung đỏ **"Sau lần cập nhật gần đây có lỗi"** ở trang Bảo trì.

**Nghĩa là gì.** Bản mới chạy không ổn nên bot tự về bản cũ; dữ liệu không mất và bản lỗi không được cài lại. Khung đỏ nghĩa là bản mới vẫn chạy nhưng một việc định kỳ bị lỗi.

**Cô làm gì.**

1. Bot đã tự quay lại: không cần làm gì, đừng bấm cập nhật lại; đợi bản sửa.
2. Có khung đỏ và bot chạy không như trước: bấm **Quay lại bản trước** (xem [Cập nhật](cap-nhat.md)).

**Khi nào nhắn Tri.** Luôn nhắn. Nhắn **ngay** nếu có tin "Không có bản tốt nào đang chạy" hoặc "Không dừng được bot cũ".

## 4. AI không trả lời

**Cô thấy gì.** Tin 🟠 **"Không gọi được AI"**, ô vàng **"AI: chưa có khoá"**, hoặc tin 🟠 **"Chi phí AI sắp chạm giới hạn"** (đã dùng 80% mức Tri đặt; hỏi Vinh trong nhóm điều hành để biết đã dùng bao nhiêu).

**Nghĩa là gì.** Bot không gọi được dịch vụ AI: khóa sai hoặc hết hạn, dịch vụ trục trặc, hoặc hết tiền trong tháng. Lệnh chính xác và tin theo lịch vẫn chạy; Vinh không trò chuyện hay chấm bài được.

**Cô làm gì.**

1. Mở **Cài đặt**, xem dòng khóa AI.
2. Ghi "chưa có" hoặc "không đọc được — hãy nhập lại": dán khóa Tri gửi, bấm **Lưu khoá**.
3. Ghi "đã có": đợi vài giờ, dịch vụ thường tự hết trục trặc.

**Khi nào nhắn Tri.** Có tin về chi phí; AI hỏng quá một ngày; cần khóa mới.

## 5. Ổ đĩa đầy hoặc sao lưu không chạy

**Cô thấy gì.** Ô vàng **"Sao lưu: đã cũ"** hoặc **"Sao lưu: chưa có bản nào"**; cảnh báo việc định kỳ **nightly-backup** bị tạm dừng; hoặc tin 🔴 **"Cơ sở dữ liệu có lỗi"**.

**Nghĩa là gì.** Bot sao lưu mỗi đêm lúc 02:30. Bản cũ thường do máy tắt hay ngủ lúc đó, hoặc ổ đĩa còn dưới 2 GB trống. "Cơ sở dữ liệu có lỗi" là kiểm tra hằng ngày thấy dữ liệu hỏng; bản sao lưu vẫn còn.

**Cô làm gì.**

1. Mở **Bảo trì**, bấm **Sao lưu ngay**. Báo "Đã sao lưu" là ổn.
2. Không thành công: mở **File Explorer** → **This PC**, xem ổ **C:** còn trống bao nhiêu. Dưới 2 GB thì dọn Thùng rác, xóa tệp riêng lớn không cần. **Không** xóa gì trong `C:\Linglot`.
3. Bấm **Sao lưu ngay** lần nữa, rồi ở phần **Công việc bị tạm dừng** bấm **Chạy lại** ở dòng **nightly-backup**. Việc khác bị tạm dừng thì hỏi Tri trước khi bấm.
4. Để máy luôn bật qua đêm.

**Khi nào nhắn Tri.** Dọn ổ đĩa rồi vẫn không sao lưu được; có tin "Cơ sở dữ liệu có lỗi" (đừng tự khôi phục); một việc bị tạm dừng lại sau khi đã bấm **Chạy lại**.

## 6. Bot không gửi một tin mà cô chờ

**Cô thấy gì.** Cô chờ bot trả lời hay gửi tin mà không thấy gì trong Zalo.

**Nghĩa là gì.** Thường bot cố ý không gửi:

- **Vinh chưa bắt đầu**, hoặc lớp đó chưa được bắt đầu: tin chỉ là nháp. Nhắn Vinh trong nhóm điều hành bảo bắt đầu, hoặc bấm **Bắt đầu** ở trang **Tính năng**.
- **Tính năng ở mức "nháp" hoặc "cần duyệt"**: xem trang **Tính năng**; tin cần duyệt chờ ban quản lý trả lời mã #A, quá 24 giờ thì hết hạn.
- **Giai đoạn thử**: bot chỉ gửi vào nhóm thử nghiệm.
- **Giờ yên lặng**: mặc định không có. Nếu có đặt ở mục Cài đặt thì tin vào nhóm phụ huynh, học sinh được giữ tới lúc hết giờ đó.
- **Nhóm chưa rõ là của ai** (xem cuối trang **Trạng thái**): thêm một thầy cô của trung tâm vào nhóm, hoặc nói cho Vinh nhóm đó của bạn nào, lớp nào.
- **Nhà đó đã được bảo ngừng nhắn**: bảo Vinh nhắn lại cho nhà đó.
- **Zalo mất kết nối**: tin chờ và được gửi khi nối lại (mục 2).
- **Zalo chặn gửi**: đèn đỏ "Gửi tin: đã ngừng hết". Bot ngừng mọi tin để tài khoản không bị khóa, sau 30 phút tự thử lại. Đừng gửi tay hàng loạt; báo Tri.
- **Đồng hồ máy sai giờ**: bot giữ tin gửi gia đình. Vào **Cài đặt** của Windows → **Thời gian và ngôn ngữ** → **Đồng bộ ngay**.
- **Bot dừng giữa lúc gửi**: bot **không** gửi lại tin không rõ đã đi chưa, vì thà thiếu một tin còn hơn gửi trùng. Vào nhóm xem; chưa có thì bảo lại Vinh.

**Cô làm gì.** Mở trang **Trạng thái** (hoặc hỏi Vinh tình trạng trong nhóm điều hành) và trang **Tính năng**, đối chiếu với danh sách trên.

**Khi nào nhắn Tri.** Không trường hợp nào ở trên giải thích được, hoặc tin lẽ ra phải đi đã quá một giờ. Bấm **Báo lỗi cho Tri** và kể cô chờ tin gì, lúc nào.
