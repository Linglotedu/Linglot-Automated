---
kind: fix
---
Nếu bản mới qua được 5 phút theo dõi nhưng sau đó bot liên tục bị lỗi trong 24 giờ đầu sau khi cập nhật, trình khởi chạy tự quay lại bản trước đã chạy tốt, đánh dấu bản mới là lỗi và gửi cảnh báo "Cập nhật không thành công, đã quay lại bản cũ". Chỉ quay lại một lần. Tin "Bot Linglot liên tục bị lỗi" nay ghi "Báo Tri ngay".
Lý do: trước đây bot có thể nằm chết nhiều giờ trong khi bản tốt vẫn còn trên máy, và nút quay lại nằm trên trang của chính con bot đang lỗi.
<!-- en -->
If a new version passes the 5-minute watch but then keeps crashing within 24 hours of the update, the launcher goes back by itself to the previous version that ran well, marks the new one as failed and raises the alert "The update failed; the old version is back". It goes back only once. The "The Linglot bot keeps crashing" alert now says "Tell Tri now".
Why: the bot could stay down for hours while a good version sat on the computer, and the rollback button is on the page of the very bot that keeps crashing.
