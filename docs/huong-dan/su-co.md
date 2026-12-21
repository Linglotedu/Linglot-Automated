# Khi có sự cố

*English: [When something goes wrong](../guides/troubleshooting.md)*

Hướng dẫn này nói sáu sự cố bot đã biết cách xử lý. Mỗi sự cố có: cô thấy gì, nghĩa là gì, cô làm gì, và khi nào nhắn Tri.

Hai nơi báo sự cố:

- **Bảng điều khiển**: trang **Trạng thái** (ô vàng ⚠ hoặc đỏ ✖) và trang **Bảo trì**, phần "Lỗi và cảnh báo gần đây".
- **Tin báo động Telegram** (Telegram là một ứng dụng nhắn tin giống Zalo, bot dùng nó để báo sự cố): gửi tới cuộc trò chuyện Telegram đã nhập lúc cài (thường là của Tri). 🔴 là nghiêm trọng, 🟠 là cần chú ý. Mỗi tin có tiếng Việt trước rồi tiếng Anh (theo cài đặt **Ngôn ngữ** của nhóm điều hành); dưới đây chỉ ghi phần tiếng Việt.

**Nút "Báo lỗi cho Tri".** Ở mọi sự cố, cô có thể bấm đúp biểu tượng **Báo lỗi cho Tri** trên màn hình nền rồi bấm nút **Báo lỗi cho Tri**. Bot gói nhật ký 3 ngày gần nhất và tình trạng máy (không có tin nhắn, khóa hay mật khẩu).

- Nếu trang báo "Đã gửi gói báo lỗi cho Tri qua e-mail. …" là xong.
- Nếu trang báo "Đã tạo gói báo lỗi (…). Chưa cài e-mail, hãy bấm “Tải gói báo lỗi về” bên dưới rồi gửi tệp cho Tri qua Zalo.":
  1. Kéo xuống phần **Báo lỗi cho Tri**. Dòng "Gói gần nhất: linglot-bao-loi-….zip (… KB, tạo lúc …)" là gói vừa tạo.
  2. Bấm **Tải gói báo lỗi về**. Trình duyệt lưu tệp vào thư mục **Tải về** (Downloads).
  3. Mở Zalo, vào cuộc trò chuyện với Tri, bấm biểu tượng kẹp giấy, chọn tệp `linglot-bao-loi-….zip` trong thư mục Tải về và gửi.

Khi nhắn Tri, cô gửi kèm ảnh chụp màn hình trang Trạng thái.

## 1. Bot không chạy, Bảng điều khiển không mở được

**Cô thấy gì.**

- Bấm biểu tượng **Bảng điều khiển Linglot** mà trình duyệt báo không truy cập được trang (ví dụ "127.0.0.1 từ chối kết nối").
- Hoặc trang Trạng thái có ô đỏ **"Bot cần được xem"**, hay ô vàng **"Bot đang khởi động"**.
- Có thể có tin Telegram 🔴 **"Bot Linglot liên tục bị lỗi"** (nghĩa là: bot cứ chạy lên rồi lại tắt nhiều lần).

**Nghĩa là gì.** Bot đang dừng, đang khởi động lại, hoặc đang cập nhật. Bot có một "người trông" chạy kèm: khi bot ngừng, người trông tự chạy lại bot sau vài giây đến vài phút. Tin "liên tục bị lỗi" nghĩa là bot đã ngừng nhiều lần trong 30 phút, người trông vẫn thử lại mỗi 10 phút. Nếu chuyện đó xảy ra trong 24 giờ sau một lần cập nhật, bot tự quay lại bản trước (bản đã chạy tốt) và có tin "Cập nhật không thành công, đã quay lại bản cũ" thay cho tin này.

**Cô làm gì.**

1. Kiểm tra máy tính đang bật, không ở màn hình ngủ, có điện.
2. Đợi 5 phút rồi mở lại bằng biểu tượng. Nếu vừa bấm cập nhật, đây là lúc bot tạm dừng.
3. Nếu trang báo "Bot đang khởi động": đợi. Quá 10 phút vẫn thế thì nhắn Tri.
4. Nếu vẫn không mở được: khởi động lại máy tính **một lần**. Bot tự chạy khi máy bật lên.
5. Nếu trang mở được và có ô đỏ "Bot cần được xem": bấm **Báo lỗi cho Tri** ở trang Bảo trì.

**Khi nào nhắn Tri.** Sau khi khởi động lại máy mà vẫn không mở được; khi có tin "Bot Linglot liên tục bị lỗi"; khi có ô đỏ "Bot cần được xem".

Nếu trình duyệt báo "Cần mã truy cập. Mở Bảng điều khiển bằng biểu tượng trên màn hình nền.", bot vẫn chạy: cô chỉ cần mở bằng biểu tượng, đừng gõ địa chỉ.

## 2. Zalo bị đăng xuất hoặc bị chiếm

**Cô thấy gì.**

- Tin Telegram 🔴 **"Zalo của bot đã dừng: tài khoản đang được dùng ở nơi khác"**, kèm giải thích: tài khoản bị một phiên khác (tức là một nơi khác đang đăng nhập cùng tài khoản: máy hoặc trình duyệt khác) chiếm hai lần trong 10 phút, nên bot ngừng kết nối để tài khoản không bị khóa.
- Hoặc trang Trạng thái có ô đỏ **"Zalo: mất kết nối"** với lý do "Tài khoản Zalo của bot đang được dùng ở nơi khác (máy hoặc trình duyệt khác), nên bot đã ngừng kết nối.", hay ô đỏ **"Zalo: cần đăng nhập lại"**.
- Hoặc tin Telegram 🔴 **"Không kết nối được Zalo"** (nghĩa là: lúc khởi động, bot không vào được Zalo).

**Nghĩa là gì.**

- "Bị chiếm": có người đăng nhập tài khoản Linglot trên Zalo máy tính hoặc Zalo Web ở chỗ khác. Bot chủ động dừng, không giành lại, vì giành qua giành lại thì Zalo có thể khóa tài khoản. Trong lúc này bot không nhận và không gửi tin. Tin đang chờ vẫn nằm trong hàng đợi; riêng câu trả lời lệnh chờ quá 2 giờ thì bị bỏ, vì trả lời quá muộn không còn ích gì.
- "Cần đăng nhập lại": phiên đăng nhập của bot hết hạn, cần quét mã QR.
- "Mất kết nối" mà không có tin bị chiếm: thường chỉ là mạng chập chờn, bot tự nối lại.

**Cô làm gì.**

Nếu ô đỏ ghi **"Zalo: cần đăng nhập lại"**:

1. Bấm **Mở** (hoặc nút **Zalo** trên menu).
2. Quét mã QR bằng Zalo trên điện thoại của tài khoản Linglot, bấm xác nhận (như bước 5 của [Cài đặt](cai-dat.md)).

Nếu có tin **"tài khoản đang được dùng ở nơi khác"**:

1. Tìm nơi đang đăng nhập tài khoản Linglot ngoài điện thoại (Zalo PC, Zalo Web trên máy khác) và đăng xuất ở đó.
2. Mở **Bảng điều khiển**, bấm **Zalo**, rồi bấm nút **Đăng nhập lại**. Trang báo "Đã bắt đầu đăng nhập lại…" và hiện mã QR mới sau vài giây.
3. Quét mã QR **một lần** bằng Zalo trên điện thoại của tài khoản Linglot, bấm xác nhận. Trang chuyển sang "Đã đăng nhập" là xong.

Nút **Đăng nhập lại** chỉ hiện khi bot đã ngừng tự kết nối lại (bị chiếm, hoặc mã QR hết hạn hay hỏng). Khi bot đang tự kết nối lại, trang ghi "Bot đang tự kết nối lại, cô chờ vài phút." và không có nút; khi mã QR đang hiện, trang ghi "Mã QR đang hiện ở trang Zalo, cô quét mã đó.". Mỗi lần tạo mã QR mới đều được đếm, kể cả khi khởi động lại máy: tối đa 1 lần mỗi 2 phút và 5 lần mỗi ngày (bấm nhiều lần liền thì Zalo có thể chặn). Khi vừa tạo mã QR, dưới nút ghi "Nếu cần mã QR mới, bot vừa tạo mã gần đây nên phải chờ tới …". Nếu mã QR đã hết hạn nhiều lần ("Mã QR đã hết hạn nhiều lần mà chưa ai quét…"), cũng bấm **Đăng nhập lại** như trên.

Nếu chỉ thấy **"Zalo: mất kết nối"** mà không có tin bị chiếm: bot tự thử lại, cô chờ. Nếu lý do là "Chưa có mạng, bot đang chờ mạng", máy tính đang mất mạng: kiểm tra Internet; khi có mạng bot tự kết nối (bot thử lại bằng phiên đăng nhập đã lưu mỗi 20 phút, không cần quét mã). Nếu mất kết nối liền hơn 20 phút, Tri nhận tin báo động 🔴 **"Zalo mất kết nối hơn 20 phút"**, và khi kết nối lại thì nhận tin "Zalo đã kết nối lại"; mỗi lần mất kết nối có tin riêng. Khi trang Zalo hiện nút **Đăng nhập lại** mà dòng Zalo vẫn đỏ, cô bấm nút đó: bot thử phiên đăng nhập đã lưu trước (trang báo "Đang kết nối bằng phiên đã lưu…" hoặc "Đã kết nối."), chỉ khi Zalo không nhận phiên đó mới hiện mã QR để quét. Nếu trang báo "Chưa có mạng, bot sẽ tự thử lại", cô không cần bấm thêm. Nút **Đăng nhập lại** chỉ bấm được 1 lần mỗi 2 phút. Nếu bấm rồi mà vẫn không được, dùng nút thứ hai **Quét mã QR mới**: bot tạo mã QR mới ngay (tính vào giới hạn mã QR) để cô quét.

**Đừng** bấm **Đăng nhập lại**, quét mã QR hay khởi động lại máy nhiều lần liền. Làm một lần, không được thì nhắn Tri.

**Khi nào nhắn Tri.** Khi bị chiếm lần thứ hai trong ngày; khi đã làm các bước trên mà Zalo vẫn đỏ; khi có tin "Không kết nối được Zalo".

## 3. Cập nhật không thành công và bot đã quay lại bản cũ

**Cô thấy gì.**

- Tin Telegram 🔴 **"Cập nhật không thành công, đã quay lại bản cũ"**: "Bản … chạy không ổn (…) nên bot đã quay lại bản …. Dữ liệu được giữ nguyên. Báo Tri."
- Trang Bảo trì, dòng Tình trạng: "Bản … chạy không ổn (…); đã quay lại bản …. Dữ liệu được giữ nguyên."
- Hoặc khung đỏ **"Sau lần cập nhật gần đây có lỗi"** trong 24 giờ sau khi cập nhật (tin Telegram 🟠 "Có lỗi sau lần cập nhật gần đây").

**Nghĩa là gì.** Bản mới chạy không ổn trong 5 phút đầu nên bot tự trở về bản cũ. Dữ liệu không mất. Bản lỗi được đánh dấu và sẽ không được cài lại trên máy này. Khung "Sau lần cập nhật gần đây có lỗi" nghĩa là bản mới vẫn chạy nhưng một việc định kỳ bị lỗi.

**Cô làm gì.**

1. Nếu bot đã tự quay lại: không cần làm gì thêm, bot đang chạy bản cũ. Đừng bấm cập nhật lại; đợi Tri ra bản sửa.
2. Nếu thấy khung "Sau lần cập nhật gần đây có lỗi" và bot chạy không như trước: bấm **Quay lại bản trước** (xem [Cập nhật](cap-nhat.md)).

**Khi nào nhắn Tri.** Luôn nhắn, để Tri biết bản nào lỗi. Nhắn **ngay** nếu thấy tin "Không có bản tốt nào đang chạy" (nghĩa là: bot không quay lại được bản cũ và không có bản nào chạy được; bot đang dừng) hoặc "Không dừng được bot cũ" (nghĩa là: bot không tắt được để đổi bản).

## 4. AI không trả lời

**Cô thấy gì.**

- Tin Telegram 🟠 **"Không gọi được AI"**: "Kiểm tra AI hằng ngày thất bại: … Các việc không cần AI vẫn chạy bình thường." (nghĩa là: mỗi ngày bot thử gọi AI một lần, và lần này không được).
- Hoặc trang Trạng thái có ô vàng **"AI: chưa có khoá"**.
- Hoặc tin 🟠 **"Chi phí AI sắp chạm giới hạn"** (nghĩa là: tiền dùng AI trong ngày hoặc trong tháng, hoặc phần riêng trong tháng của một tính năng như chấm bài, đã tới 80% mức tối đa Tri đặt). Muốn xem đã dùng bao nhiêu, gõ `Chi phí AI tháng này` trong nhóm điều hành.

**Nghĩa là gì.** Bot không gọi được dịch vụ AI: khóa sai hoặc hết hạn, dịch vụ đang trục trặc, hoặc hết tiền dùng trong tháng. Ở giai đoạn này, sổ nhóm và phòng điều khiển **không cần AI**: lệnh vẫn chạy, tin vẫn gửi. Bot báo một lần mỗi lần AI hỏng, không báo lặp lại mỗi ngày.

**Cô làm gì.**

1. Mở **Cài đặt**, xem dòng **Khoá AI Gemini**.
2. Nếu ghi "chưa có" hoặc "không đọc được — hãy nhập lại": dán khóa Tri gửi vào ô, bấm **Lưu khoá**.
3. Nếu ghi "đã có": đợi vài giờ, dịch vụ AI thường tự hết trục trặc.

**Khi nào nhắn Tri.** Khi có tin "Chi phí AI sắp chạm giới hạn"; khi AI hỏng quá một ngày; khi cần khóa mới.

## 5. Ổ đĩa đầy hoặc sao lưu không chạy

**Cô thấy gì.**

- Trang Trạng thái có ô vàng **"Sao lưu: đã cũ"** (bản gần nhất đã hơn 36 giờ) hoặc **"Sao lưu: chưa có bản nào"**.
- Trang Bảo trì, phần "Lỗi và cảnh báo gần đây", có dòng "Một công việc định kỳ đã bị tạm dừng" hay "Công việc định kỳ không chạy được" (công việc định kỳ là việc bot tự làm theo giờ) nhắc tới **nightly-backup** (sao lưu đêm).
- Hoặc tin Telegram 🔴 **"Cơ sở dữ liệu có lỗi"** (cơ sở dữ liệu là kho lưu mọi thông tin của bot: nhóm, học sinh, tin đã gửi).

**Nghĩa là gì.** Bot sao lưu mỗi đêm lúc 02:30. Bản sao lưu cũ thường do máy tắt hoặc ngủ lúc đó, hoặc ổ đĩa sắp đầy (bot cần ít nhất 2 GB trống). "Cơ sở dữ liệu có lỗi" nghĩa là kiểm tra hằng ngày thấy dữ liệu bị hỏng; bản sao lưu gần nhất vẫn còn.

**Cô làm gì.**

1. Mở **Bảo trì**, bấm **Sao lưu ngay**.
   - Trang báo "Đã sao lưu (… MB)." là ổn.
   - Trang báo "Sao lưu không thành công. Bấm “Báo lỗi cho Tri”." thì làm tiếp bước 2.
2. Xem ổ đĩa: mở **File Explorer**, bấm **This PC** (Máy tính này), xem ổ **C:** còn trống bao nhiêu.
3. Nếu còn dưới 2 GB: dọn **Thùng rác**, xóa bớt tệp riêng lớn không cần (phim, tệp tải về cũ). **Không** xóa gì trong thư mục `C:\Linglot`.
4. Bấm **Sao lưu ngay** lần nữa.
5. Để máy luôn bật qua đêm.

Nếu có tin **"Cơ sở dữ liệu có lỗi"**: không tự khôi phục, nhắn Tri ngay.

**Việc định kỳ bị tạm dừng.** Khi một việc định kỳ lỗi 3 lần liền, bot tạm dừng nó và báo "Một công việc định kỳ đã bị tạm dừng". Mở **Bảo trì**, phần **Công việc bị tạm dừng**: mỗi dòng có tên việc, lý do và nút **Chạy lại**. Sao lưu đêm thường bị tạm dừng vì ổ đĩa đầy: dọn ổ đĩa như trên, bấm **Sao lưu ngay** cho chắc, rồi bấm **Chạy lại** ở dòng **nightly-backup**. Trang báo "Đã bật lại công việc … Lần chạy tới: …". Với việc khác, nhắn Tri trước khi bấm **Chạy lại**.

**Khi nào nhắn Tri.** Khi "Sao lưu ngay" vẫn không thành công sau khi dọn ổ đĩa; khi có tin "Cơ sở dữ liệu có lỗi"; khi một việc định kỳ bị tạm dừng lại sau khi đã bấm **Chạy lại**.

## 6. Bot không gửi một tin mà cô chờ

**Cô thấy gì.** Cô chờ bot trả lời, gửi thông báo, hoặc gửi tin buổi sáng, mà không thấy gì trong Zalo.

**Nghĩa là gì.** Thường không phải lỗi. Bot cố ý không gửi trong các trường hợp sau:

- **Tính năng đang ở mức "nháp"**: bot chỉ soạn nháp. Xem ở **Tính năng**, dòng "… bản nháp".
- **Tính năng đang ở mức "cần duyệt"**: bot đang chờ ban quản lý trả lời mã #A trong nhóm điều hành. Sau 24 giờ không ai duyệt thì bot báo "#A… đã hết hạn, chưa có gì được gửi."
- **Giai đoạn thử**: hiện bot chỉ gửi vào nhóm thử nghiệm. Gửi tới nhóm lớp thì bot trả lời "Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm. Tin này chưa được gửi đi."
- **Giờ yên lặng 23:30 đến 06:00**: bot không gửi vào nhóm có phụ huynh, học sinh. Tin đã duyệt muộn được giữ tới 06:00.
- **Gõ lệnh sai chỗ hoặc thiếu quyền**: bot chỉ nghe lệnh ở nhóm điều hành, nhóm thử nghiệm và tin nhắn riêng, và chỉ từ ban quản lý.
- **Zalo đang mất kết nối**: tin nằm chờ trong hàng đợi và được gửi khi nối lại; câu trả lời lệnh đã chờ quá 2 giờ thì bị bỏ (xem mục 2).
- **Đồng hồ máy tính sai giờ**: bot tạm giữ tin gửi phụ huynh, học sinh, có cảnh báo "Đồng hồ máy tính bị lệch".
- **Vinh chưa bắt đầu**: tin tự động chỉ là bản nháp cho tới khi cô nhắn "Vinh bắt đầu đi" (hoặc bấm **Bắt đầu** ở trang **Tính năng**). Nếu chỉ bắt đầu với vài lớp thì các lớp khác vẫn là nháp.
- **Nhóm Vinh chưa rõ**: bot không gửi gì vào nhóm chưa rõ là của ai (xem cuối trang **Trạng thái**). Thêm một thầy cô của trung tâm vào nhóm, hoặc nói cho Vinh: "nhóm … là của bạn … lớp …".
- **Nhà đã bảo ngừng nhắn**: gõ `nhắn lại nhà Khôi lớp B1.9`.
- **Zalo chặn gửi từ tài khoản Linglot**: trang **Trạng thái** có đèn đỏ "Gửi tin: đã ngừng hết". Zalo từ chối nhiều tin liên tiếp ở ít nhất ba nhóm khác nhau, nên bot ngừng gửi mọi tin để tài khoản không bị khoá. Cô đừng gửi tay hàng loạt từ tài khoản này; báo Tri. Sau 30 phút bot tự thử gửi một tin vào nhóm điều hành (rồi thưa dần nếu vẫn bị từ chối); gửi được thì bot gửi lại như thường và Tri nhận tin "Zalo nhận tin trở lại". Muốn gửi lại ngay: gõ `tiếp tục gửi` trong nhóm điều hành rồi duyệt mã #A hiện trên trang **Trạng thái**.
- **Bot dừng giữa lúc gửi**: có cảnh báo "Có tin nhắn đang gửi dở khi bot dừng". Bot **không** gửi lại những tin không rõ đã đi hay chưa, vì thà thiếu một tin còn hơn gửi trùng hai lần cho phụ huynh.

**Cô làm gì.**

1. Gõ `Trạng thái` trong nhóm điều hành, hoặc mở trang **Trạng thái**. Xem Zalo, Hàng đợi, và dòng "Giai đoạn thử".
2. Mở **Tính năng**: tính năng đó đang ở mức nào, có bản nháp không.
3. Nếu là chờ duyệt: trả lời mã #A (xem [Dùng hằng ngày](su-dung.md)).
4. Nếu có cảnh báo "Có tin nhắn đang gửi dở…": vào nhóm xem tin đã tới chưa. Chưa tới thì gõ lại lệnh.
5. Nếu có cảnh báo "Đồng hồ máy tính bị lệch": vào **Cài đặt** của Windows, chọn **Thời gian và ngôn ngữ**, bấm **Đồng bộ ngay**.

**Khi nào nhắn Tri.** Khi không trường hợp nào ở trên giải thích được; khi một tin lẽ ra phải gửi đã quá một giờ mà hàng đợi vẫn trống. Bấm **Báo lỗi cho Tri** và kể cô chờ tin gì, lúc nào.
