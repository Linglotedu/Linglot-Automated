---
kind: fix
---
Sau khi bấm Chuyển máy, dịch vụ của bot trên máy cũ vẫn được bật cho tới khi cô bấm "Tắt hẳn bot trên máy này", nên nếu máy khởi động lại trước khi tải tệp, Bảng điều khiển vẫn mở và vẫn tải được tệp chuyển máy (bot cũ vẫn không chạy). Nút "Tắt hẳn" chỉ làm việc khi tệp chuyển máy đã được tải về hết, và cần gõ chữ DA CHEP (hoặc COPIED).
Lý do: trước đây mất điện hay khởi động lại máy trước khi tải tệp làm tệp kẹt trong thư mục dữ liệu khoá kín, và một lần bấm vội "Tắt hẳn" làm mất đường tải tệp.
<!-- en -->
After pressing Move, the bot's service on the old computer stays enabled until "Switch the bot off for good on this computer" is pressed, so if the computer restarts before the file is downloaded, the dashboard still opens and the move file can still be downloaded (the old bot still does not run). "Switch off for good" only works once the move file has been downloaded whole, and needs the word COPIED (or DA CHEP) typed.
Why: a power cut or restart before the download used to strand the file in the locked data folder, and one hasty press of "Switch off" removed the way to download it.
