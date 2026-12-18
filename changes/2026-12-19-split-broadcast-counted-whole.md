---
kind: core
---
Một tin gửi hàng loạt dài được chia làm nhiều phần. Trước đây bot chỉ nhìn phần đầu: phần đầu đi rồi là nhóm được
tính "đã nhận", nhóm sau được gửi luôn, và "dừng" chỉ dừng phần đầu. Nay một nhóm chỉ được tính đã nhận khi mọi phần
đã đi; nhóm sau chỉ bắt đầu khi nhóm trước xong hẳn; nhóm chỉ nhận được một phần được báo là chưa nhận và không bao giờ
bị gửi lại (gửi lại sẽ lặp phần đầu); dừng gửi hủy mọi phần còn chờ.
<!-- en -->
A long broadcast message is split into several parts. Before, the bot looked only at the first part: once it went, the
group counted as "received", the next group started at once, and a stop stopped only the first part. Now a group counts
as received only when every part went out; the next group starts only when the previous one is fully done; a group that
got only some parts is reported as not received and is never sent again (that would repeat the first part); and
stopping a broadcast cancels every part still waiting.
