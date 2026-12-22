# Cập nhật bot và quay lại bản trước

*English: [Updating, and going back to the previous version](../guides/updates.md)*

Mỗi lần Tri sửa bot, một bản mới được đưa lên GitHub (trang web nơi Tri cất mã và các bản của bot). Máy **tự cập nhật** mỗi đêm lúc 03:00, nên thường cô không phải làm gì.

## Tự cập nhật mỗi đêm

- 03:00 (giờ Việt Nam) máy kiểm tra bản mới. Có thì máy sao lưu, thử, chuyển sang bản mới, theo dõi 5 phút, và tự quay lại bản cũ nếu bản mới không chạy.
- Hôm bot đang gửi tin hàng loạt thì để sang đêm sau. Tri nhận tin Telegram khi xong hoặc khi lỗi.
- Muốn tạm dừng (ví dụ tuần thi): trang **Bảo trì**, phần **Cập nhật**, bấm **Tạm dừng tự cập nhật**; bấm **Bật lại tự cập nhật** để bật lại.
- Đổi giờ: **Cài đặt** → **Nâng cao** → **Sửa cài đặt** → **Tự cập nhật**, sửa "Giờ tự cập nhật (giờ Việt Nam)" rồi bấm **Lưu**. Chỉ đổi khi Tri đồng ý.

## Cập nhật ngay bằng nút

Nên làm lúc ít việc, vì bot dừng vài phút.

1. Bấm đúp biểu tượng **Cập nhật Linglot** trên màn hình nền. Trang **Bảo trì** mở ra.
2. Ở phần **Cập nhật**, bấm **Cập nhật bây giờ**. Máy kiểm tra lại ngay và chỉ cài khi có bản mới hơn.
3. Trang hỏi lại và hiện **Ghi chú cập nhật**: mỗi bản đổi gì, tiếng Việt rồi tiếng Anh. Đọc qua rồi bấm **Đồng ý, cập nhật**.
4. Bấm F5 vài phút một lần. Dòng Tình trạng đổi dần từ "Đang tải bản …" tới **"Đã cập nhật lên bản …"**. Lúc "Đang chuyển sang bản …" Bảng điều khiển không mở được vài phút: bình thường, cô đợi rồi mở lại.

![Trang Bảo trì: Cập nhật, Sao lưu và khôi phục, Báo lỗi cho Tri](../images/dashboard-maintenance.png)

## Khi cập nhật không thành công

Dòng Tình trạng nói rõ chuyện gì xảy ra:

- "Không kiểm tra được bản mới: không kết nối được với GitHub …": máy mất mạng. Kiểm tra Internet rồi bấm lại.
- "Bản … không qua bước tự kiểm tra …" hoặc "Bản … chạy không ổn …; đã quay lại bản …": bot vẫn chạy bản cũ, dữ liệu giữ nguyên. Không cần làm gì, nhắn Tri.
- "Bản … đã được thử trên máy này và không chạy được; chờ bản sau.": bản lỗi đó không được cài lại. Đợi bản sửa của Tri.
- "Không nối được với trình cập nhật …": bot đang chạy kiểu thử của Tri, hai nút Cập nhật và Quay lại không dùng được. Nhắn Tri.

Chi tiết ở [Khi có sự cố](su-co.md).

## Quay lại bản trước

Dùng khi sau cập nhật bot làm không như trước (trả lời sai, thiếu việc). Trong 24 giờ sau cập nhật, nếu một việc định kỳ bị lỗi, trang Bảo trì hiện khung đỏ **"Sau lần cập nhật gần đây có lỗi"** để nhắc.

1. Mở **Bảo trì**, phần **Cập nhật**, bấm **Quay lại bản trước**.
2. Trang ghi bot sẽ về bản nào. Bấm **Đồng ý, quay lại bản trước**.
3. Đợi vài phút, mở lại Bảng điều khiển: Tình trạng ghi "Đã quay lại bản …".
4. Nhắn Tri: bản nào lỗi, cô thấy gì.

Không mất dữ liệu, và bấm nhầm hai lần cũng không sao. Sau đó máy không tự cài lại bản vừa rời; bản sửa mới hơn của Tri sẽ tự được cài.

## Trang Bảo trì có gì

1. **Cập nhật**: bản đang chạy, các nút ở trên, và mục **Tự cập nhật**.
2. **Sao lưu và khôi phục**: nút **Sao lưu ngay** và bảng các bản sao lưu. Bot tự sao lưu mỗi đêm lúc 02:30, giữ 30 bản. Phần **Nhận dữ liệu từ máy cũ** chỉ dùng khi [chuyển máy](chuyen-may.md).
3. **Báo lỗi cho Tri**: tạo gói nhật ký 3 ngày rồi **Tải gói báo lỗi về** để gửi Tri qua Zalo. Gói không có tin nhắn, khóa hay mật khẩu.
4. **Công việc bị tạm dừng**: việc bot dừng vì lỗi nhiều lần, có nút **Chạy lại** (xem [Khi có sự cố](su-co.md)).
5. **Lỗi và cảnh báo gần đây**: 20 cảnh báo mới nhất.
6. **Chuyển máy**: xem [Chuyển máy](chuyen-may.md).

**Khôi phục** thay toàn bộ dữ liệu bằng một bản cũ; dữ liệu sau lúc đó mất. Chỉ làm khi Tri bảo. Bot tự lưu dữ liệu hiện tại thành tệp `linglot-truoc-khoi-phuc-….tar.gz` trước, nên chọn nhầm thì khôi phục lại tệp đó. Sau khi khôi phục, bot bỏ tin chưa gửi để không gửi trùng.
