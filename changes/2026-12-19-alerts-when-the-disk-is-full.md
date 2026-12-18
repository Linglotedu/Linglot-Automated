---
kind: core
---
Khi ổ đĩa đầy hoặc cơ sở dữ liệu đang bận, bot không ghi được cảnh báo vào sổ. Trước đây cảnh báo đó bị bỏ luôn, kể cả cảnh báo nghiêm trọng, nên không ai được báo. Nay bot vẫn gửi thẳng cảnh báo nghiêm trọng và cảnh báo thường qua Telegram (và e-mail nếu có), mỗi loại tối đa một lần mỗi giờ để không gửi dồn.
<!-- en -->
When the disk is full or the database is busy, the bot cannot write an alert into its log. Until now that alert was dropped, critical ones included, so nobody was told. Now the bot still sends critical alerts and warnings straight to Telegram (and e-mail when set up), at most once an hour for each kind, so it does not flood.
