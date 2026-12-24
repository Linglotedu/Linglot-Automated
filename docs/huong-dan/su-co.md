# Khi có sự cố

*English: [Troubleshooting](../guides/troubleshooting.md)*

Tìm điều cô thấy ở cột trái, làm theo cột phải. Sự cố hiện ở trang **Trạng thái** (vàng ⚠, đỏ ✖) và được nhắn cho Tri qua Telegram.

**Báo lỗi cho Tri**: trang **Bảo trì**, bấm **Báo lỗi cho Tri**. Nếu trang không báo đã gửi qua e-mail, bấm **Tải gói báo lỗi về** rồi gửi tệp cho Tri qua Zalo. Gói không có tin nhắn, khoá hay mật khẩu.

Bot chạy trên máy chủ thì Tri lo phần máy, ổ đĩa và khởi động lại. Các việc ghi "máy Windows" chỉ dành cho bot chạy trên máy Windows.

## Bot và Bảng điều khiển

| Cô thấy | Cô làm |
|---|---|
| Bảng điều khiển không mở được, hoặc "Bot đang khởi động" | Đợi 5 phút rồi mở lại; bot tự chạy lại. Quá 10 phút: nhắn Tri. Máy Windows: xem máy có bật không, rồi khởi động lại máy **một lần** |
| "Bot cần được xem", "Bot Linglot liên tục bị lỗi" | Báo lỗi cho Tri |
| Quên mật khẩu Bảng điều khiển | Máy chủ: nhờ Tri đặt lại. Máy Windows: trên chính máy đó, bấm **Quên mật khẩu?** và xin Tri mã dùng một lần |
| "Cập nhật không thành công, đã quay lại bản cũ" | Bot vẫn chạy bản cũ, dữ liệu còn nguyên. Nhắn Tri, đừng cập nhật lại |
| "Sau lần cập nhật gần đây có lỗi" | Nhắn Tri. Máy Windows: bot chạy không như trước thì [quay lại bản trước](may-windows.md#cập-nhật) |
| "Không có bản tốt nào đang chạy", "Không dừng được bot cũ" | Nhắn Tri **ngay** |

## Zalo

| Cô thấy | Cô làm |
|---|---|
| "Zalo: mất kết nối" | Đợi 10 phút, bot tự nối lại. Vẫn đỏ thì làm như dòng dưới |
| "Zalo: cần đăng nhập lại" | Trang **Zalo**, bấm **Đăng nhập lại**. Nếu hiện mã QR, quét **một lần** bằng điện thoại của tài khoản Linglot. Vẫn không được thì bấm **Quét mã QR mới** |
| "Tài khoản đang được dùng ở nơi khác" | Đăng xuất tài khoản Linglot ở Zalo PC hay Zalo Web nơi khác, rồi bấm **Đăng nhập lại**. Bị lần thứ hai trong ngày: nhắn Tri |
| "Gửi tin: đã ngừng hết" | Zalo đang chặn gửi. Bot tự thử lại sau 30 phút. Đừng gửi tay hàng loạt; nhắn Tri |

Đừng bấm hay quét liên tục: bot chỉ tạo một mã QR mỗi 2 phút, tối đa 5 mã mỗi giờ, và quét nhiều thì Zalo có thể khoá tài khoản. Tin đang chờ được gửi khi Zalo nối lại.

## AI

Khi AI hỏng, tin theo lịch vẫn chạy, nhưng Vinh không trò chuyện, đọc ảnh hay chấm bài được.

| Cô thấy | Cô làm |
|---|---|
| "AI: chưa có khoá", "Khoá AI bị từ chối" | Trang **Cài đặt**, dán khoá Tri gửi, bấm **Lưu khoá** |
| "Tài khoản AI cần thanh toán", "Chi phí AI sắp chạm giới hạn" | Nhắn Tri |
| "Không gọi được AI", "AI: đang bị từ chối hoặc lỗi" | Đợi vài giờ. Quá một ngày: nhắn Tri |

## Sao lưu và dữ liệu

| Cô thấy | Cô làm |
|---|---|
| "Sao lưu: đã cũ" hoặc "chưa có bản nào" | Trang **Bảo trì**, bấm **Sao lưu ngay**. Không được: nhắn Tri. Máy Windows: dọn ổ C: cho còn trên 2 GB, đừng xoá gì trong `C:\Linglot`, và để máy bật qua đêm (bot sao lưu lúc 02:30) |
| Công việc **nightly-backup** bị tạm dừng | Sao lưu được rồi thì bấm **Chạy lại** ở dòng đó. Việc khác bị tạm dừng thì hỏi Tri trước |
| "Cơ sở dữ liệu có lỗi" | Nhắn Tri **ngay**, đừng tự khôi phục |

## Vinh không gửi tin cô chờ

Xem lần lượt:

1. **Vinh đã bắt đầu với lớp đó chưa?** Chưa thì tin chỉ là nháp: [cho Vinh chạy thật](bat-dau-chay-that.md).
2. **Tính năng đang ở mức nào?** Trang **Tính năng**: "tắt" và "nháp" thì không gửi; "cần duyệt" thì chờ ban quản lý trả lời mã #A trong 24 giờ.
3. **Có ai bấm dừng gửi không?** Trang **Trạng thái**, bấm **Cho Vinh gửi lại**.
4. **Vinh có biết nhóm đó của ai không?** Trang **Trạng thái**, phần "Nhóm chưa rõ": nói cho Vinh nhóm đó của bạn nào, lớp nào.
5. **Nhà đó đã được bảo ngừng nhắn?** Bảo Vinh nhắn lại.
6. **Có đặt giờ im lặng hay chế độ thử không?** Mặc định không có giờ im lặng; chế độ thử thì nhờ Tri tắt.
7. **Đồng hồ máy sai giờ?** Bot giữ tin gửi gia đình. Máy Windows: Cài đặt của Windows, **Thời gian và ngôn ngữ**, **Đồng bộ ngay**.

Bot dừng đúng lúc đang gửi thì không gửi lại tin đó, để tránh gửi trùng: vào nhóm xem, chưa có thì bảo lại Vinh.

Vẫn không rõ vì sao: báo lỗi cho Tri, kể cô chờ tin gì, lúc nào.
