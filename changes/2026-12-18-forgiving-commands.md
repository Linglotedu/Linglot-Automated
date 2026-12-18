---
kind: core
---
Lệnh dễ gõ hơn: bot hiểu lệnh bằng tiếng Việt và tiếng Anh ("trạng thái" hoặc "status", "đã gửi gì hôm nay" hoặc "what was sent today", "gửi các nhóm …:" hoặc "send to groups …:", "hủy tin giữ" hoặc "cancel held", "đồng bộ nhóm" hoặc "sync groups", "nhóm chưa khớp" hoặc "unmatched groups"). Gõ sai một chút, quên dấu, hay còn sót chữ Telex/VNI ("trangj thais") thì bot vẫn hiểu các lệnh chỉ để xem. Khi chưa chắc, bot hỏi lại "Ý cô là “Trạng thái”? Trả lời 'đúng'". Lệnh gửi tin, hủy tin hay đổi gì đó thì không bao giờ tự làm khi đoán: bot chỉ nhắc cách gõ đúng. Tin không ai gọi bot thì bot vẫn im lặng. Lệnh "nhóm chưa khớp" chỉ để xem nên không cần duyệt nữa.
Lý do: nhân viên gõ nhanh trên điện thoại hay sai dấu và sai chính tả.

Commands are more forgiving: the bot understands them in Vietnamese and English ("trạng thái" or "status", "đã gửi gì hôm nay" or "what was sent today", "gửi các nhóm …:" or "send to groups …:", "hủy tin giữ" or "cancel held", "đồng bộ nhóm" or "sync groups", "nhóm chưa khớp" or "unmatched groups"). A small typo, missing accents or Telex/VNI leftovers ("trangj thais") still work for commands that only show something. When unsure, the bot asks "Did you mean “Status”? Reply 'yes'". A command that sends, cancels or changes something never runs on a guess: the bot only shows how to type it. Chatter not addressed to the bot still gets no answer. "Unmatched groups" only shows a list, so it no longer needs an approval.
Why: staff typing quickly on a phone often miss accents and make typos.
