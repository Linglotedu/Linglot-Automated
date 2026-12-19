---
kind: fix
---
Trình cài đặt dừng ở bước 2 với lỗi "EPERM … mkdir 'C:\'" trên máy Windows thật: Windows không cho tạo lại ổ C:\. Giờ trình cài đặt chỉ tạo thư mục cha khi nó chưa có. Bản sao lưu ra ngoài cũng vậy khi chọn cả một ổ (ví dụ E:\).
<!-- en -->
The installer stopped at step 2 with "EPERM … mkdir 'C:\'" on a real Windows machine: Windows refuses to create the C:\ drive again. The installer now creates the parent folder only when it is missing. The off-site backup copy does the same when a whole drive (for example E:\) is chosen.
