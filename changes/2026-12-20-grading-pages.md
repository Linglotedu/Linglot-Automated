---
kind: internal
---
Chuẩn bị cho việc chấm bài: bot đã biết đọc ảnh và tệp PDF học sinh gửi thành từng trang. Ảnh chụp ngang được xoay
đứng lại, ảnh chụp hơi nghiêng được chỉnh thẳng, ảnh lớn được thu nhỏ còn tối đa 2000 điểm ảnh; mỗi trang PDF thành
một ảnh, tối đa 10 trang (trang thừa được báo lại). Một ảnh gửi lại hai lần được nhận ra là cùng một trang, để chỉ chấm
một lần. Ảnh hỏng, ảnh quá nhỏ hay loại tệp không đọc được đều có lý do rõ ràng để báo cho học sinh. Chưa có gì thay đổi
với người dùng: tính năng chấm bài sẽ dùng phần này sau.

Thêm hai thư viện, vì sao: `@napi-rs/canvas` (xử lý ảnh, có sẵn bản dựng cho Windows và Linux nên không cần biên dịch,
chạy được cả trên máy Windows lẫn trong Docker) và `pdfjs-dist` (của Mozilla, vẽ trang PDF lên chính thư viện ảnh đó).
Cả hai được cài bên cạnh bot.mjs như better-sqlite3; bản phát hành nặng thêm khoảng 50 MB khi giải nén.
`self-test` (cả trên máy lẫn trong Docker) giờ vẽ thử một ảnh và một tệp PDF mẫu: nếu một trong hai thư viện không
chạy được trên máy đó, tự kiểm tra báo KHÔNG ĐẠT và bản cập nhật không được cài.
<!-- en -->
Groundwork for grading: the bot can now turn the photos and PDFs a student sends into pages. A sideways photo is turned
upright, a slightly slanted one is straightened, a large one is scaled to at most 2000 px; each PDF page becomes an
image, at most 10 pages (the rest are reported). The same photo sent twice is recognised as the same page, so it is
graded once. A corrupt photo, one too small to read, or a file of another kind each comes with a clear reason to tell
the student. Nothing changes for anyone yet: the grading feature will use this later.

Two libraries added, and why: `@napi-rs/canvas` (image handling; it ships prebuilt for Windows and Linux, so nothing is
compiled, and it runs on the Windows machine and in Docker alike) and `pdfjs-dist` (Mozilla's PDF renderer, which draws
pages onto that same canvas). Both are installed beside bot.mjs like better-sqlite3; the release grows by about 50 MB unpacked.
`self-test` (on the machine and in Docker) now draws a sample photo and PDF: if either library does not run there, the
self-test fails and the update is not installed.
