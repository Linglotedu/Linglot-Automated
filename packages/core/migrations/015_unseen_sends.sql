-- What Zalo took and showed to nobody (it gives such a message the number 0) stood here as sent.
UPDATE outbox SET state = 'skipped', reason = 'taken by Zalo, shown to nobody' WHERE state = 'sent' AND sent_msg_id = '0';
