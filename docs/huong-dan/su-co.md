# Khi có sự cố

*English: [Troubleshooting](../guides/troubleshooting.md)*

Tìm điều cô thấy ở cột trái, làm theo cột phải. Sự cố hiện ở trang **Trạng thái** (vàng ⚠, đỏ ✖) và được nhắn cho Tri qua Telegram.

**Báo lỗi cho Tri**: trang **Bảo trì**, bấm **Báo lỗi cho Tri**. Nếu trang không báo đã gửi qua e-mail, bấm **Tải gói báo lỗi về** rồi gửi tệp cho Tri qua Zalo. Gói không có tin nhắn, khoá hay mật khẩu.

Bot chạy trên máy chủ; Tri lo phần máy, ổ đĩa và khởi động lại.

## Bot và Bảng điều khiển

| Cô thấy | Cô làm |
|---|---|
| Bảng điều khiển không mở được, hoặc "Bot đang khởi động" | Đợi 5 phút rồi mở lại; bot tự chạy lại. Quá 10 phút: nhắn Tri. |
| "Bot cần được xem" | Báo lỗi cho Tri |
| Quên mật khẩu Bảng điều khiển | Nhờ Tri đặt lại |

Bản mới không chạy được thì máy chủ tự quay lại bản trước; dữ liệu còn nguyên.

## Zalo

| Cô thấy | Cô làm |
|---|---|
| "Zalo: mất kết nối" | Đợi 10 phút, bot tự nối lại. Vẫn đỏ thì làm như dòng dưới |
| "Zalo: cần đăng nhập lại" | Trang **Zalo**, bấm **Đăng nhập lại**. Nếu hiện mã QR, quét **một lần** bằng điện thoại của tài khoản Linglot. Vẫn không được thì bấm **Quét mã QR mới** |
| "Tài khoản đang được dùng ở nơi khác" | Đăng xuất tài khoản Linglot ở Zalo PC hay Zalo Web nơi khác, rồi bấm **Đăng nhập lại**. Bị lần thứ hai trong ngày: nhắn Tri |
| "Gửi tin: đã ngừng hết" | Zalo đang chặn gửi. Bot tự thử lại sau 30 phút. Đừng gửi tay hàng loạt; nhắn Tri |

Đừng bấm hay quét liên tục: bot chỉ tạo một mã QR mỗi 2 phút, tối đa 5 mã mỗi giờ, và quét nhiều thì Zalo có thể khoá tài khoản. Tin đang chờ được gửi khi Zalo nối lại.

## AI

Khi AI hỏng, tin theo lịch vẫn chạy, nhưng Vinh không trò chuyện, đọc ảnh hay chấm bài được. Ảnh và kết quả gửi trong lúc đó chờ tối đa ba ngày, Workbook chờ tới khi AI có lại; bạn nào còn ảnh đang chờ thì không bị nhắc bài. Việc đã nhờ Vinh thì phải nhắn lại.

| Cô thấy | Cô làm |
|---|---|
| "AI: chưa có khoá", "Khoá AI bị từ chối" | Trang **Cài đặt**, dán khoá Tri gửi, bấm **Lưu khoá** |
| "Tài khoản AI cần thanh toán", "Chi phí AI sắp chạm giới hạn" | Nhắn Tri |
| "Không gọi được AI", "AI: đang bị từ chối hoặc lỗi" | Đợi vài giờ. Quá một ngày: nhắn Tri |

## Sao lưu và dữ liệu

| Cô thấy | Cô làm |
|---|---|
| "Sao lưu: đã cũ" hoặc "chưa có bản nào" | Trang **Bảo trì**, bấm **Sao lưu ngay**. Không được: nhắn Tri. (Bot tự sao lưu lúc 02:30.) |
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
7. **Đồng hồ máy sai giờ?** Bot giữ tin gửi gia đình. Nhắn Tri.
8. **Tin vào nhóm chính không hiện lên?** Nhóm chỉ cho trưởng nhóm, phó nhóm gửi tin: đặt tài khoản Linglot làm phó nhóm. Bảng thống kê thứ 2 thì Vinh nhờ thầy cô đăng.

Tin cô nhờ mà Zalo lỗi thì Vinh nhắn lại ở nơi cô nhờ. Tin đứt giữa chừng thì Vinh không tự gửi lại, để tránh gửi trùng: vào nhóm xem, chưa có thì bảo lại Vinh.

Vẫn không rõ vì sao: báo lỗi cho Tri, kể cô chờ tin gì, lúc nào.
