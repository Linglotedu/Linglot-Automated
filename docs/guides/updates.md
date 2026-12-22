# Updating, and going back to the previous version

*Tiếng Việt: [Cập nhật bot và quay lại bản trước](../huong-dan/cap-nhat.md) (the Vietnamese guide is the main one)*

Each time Tri changes the bot, a new version is published on GitHub (the website where Tri keeps the code and the bot's releases). The computer **updates itself** every night at 03:00, so usually there is nothing to do.

## The nightly automatic update

- At 03:00 (Vietnam time) the computer checks for a new version. If there is one, it backs up, tests, switches, watches for 5 minutes, and goes back to the old version by itself if the new one does not run.
- On a day a broadcast is running it waits until the next night. Tri gets a Telegram message when it finishes or fails.
- To pause it (for example in an exam week): **Maintenance** page, **Update** section, press **Pause automatic updates**; press **Turn automatic updates back on** to restart it.
- To change the time: **Settings** → **Advanced** → **Change settings** → **Automatic update**, change "Time of the automatic update (Vietnam time)" and press **Save**. Only when Tri agrees.

## Updating now with the button

Pick a quiet time, because the bot stops for a few minutes.

1. Double-click the **Cập nhật Linglot** (Update Linglot) icon on the desktop. The **Maintenance** page opens.
2. Under **Update**, press **Update now**. The computer checks again at once and installs only if there is a newer version.
3. The page asks again and shows the **Update notes**: what each version changed, in Vietnamese then English. Read them, then press **Yes, update**.
4. Press F5 every few minutes. The State line goes from "Đang tải bản …" (downloading) to **"Đã cập nhật lên bản …"** (updated). While it says "Đang chuyển sang bản …" (switching) the dashboard does not open for a few minutes: that is normal, wait and open it again.

![The Maintenance page: Update, Backup and restore, Report a problem](../images/dashboard-maintenance.png)

## When an update fails

The State line says what happened (in Vietnamese):

- "Không kiểm tra được bản mới: không kết nối được với GitHub …": no network. Check the Internet and press again.
- "Bản … không qua bước tự kiểm tra …" or "Bản … chạy không ổn …; đã quay lại bản …": the bot still runs the old version, data unchanged. Nothing to do; message Tri.
- "Bản … đã được thử trên máy này và không chạy được; chờ bản sau.": that faulty version will not be installed again. Wait for Tri's fix.
- "Cannot reach the updater …": the bot runs in Tri's test setup and the Update and Go back buttons do not work. Message Tri.

Details in [When something goes wrong](troubleshooting.md).

## Going back to the previous version

Use it when the bot does not work as before after an update (wrong answers, missing work). In the 24 hours after an update, if a scheduled job fails, the Maintenance page shows a red box **"Errors after the recent update"** as a reminder.

1. Open **Maintenance**, section **Update**, press **Go back to the previous version**.
2. The page says which version it goes back to. Press **Yes, go back to the previous version**.
3. Wait a few minutes and open the dashboard again: the State line says "Đã quay lại bản …" (back on version …).
4. Message Tri: which version was faulty and what you saw.

No data is lost, and pressing twice does no harm. The computer will not reinstall the version you left by itself; Tri's newer fix installs itself.

## What is on the Maintenance page

1. **Update**: the running version, the buttons above, and **Automatic update**.
2. **Backup and restore**: **Back up now** and the table of backups. The bot backs up every night at 02:30 and keeps 30. **Receive the data from the old computer** is only for [moving computers](moving-computers.md).
3. **Report a problem to Tri**: makes a bundle of the last 3 days of logs, then **Download the problem report** to send it to Tri over Zalo. It holds no messages, keys or passwords.
4. **Paused jobs**: jobs the bot stopped after repeated errors, with **Run again** (see [When something goes wrong](troubleshooting.md)).
5. **Recent errors and alerts**: the 20 newest alerts.
6. **Move to another computer**: see [Moving the bot to another computer](moving-computers.md).

**Restore** replaces all data with an older copy; anything after that time is lost. Only when Tri says so. The bot first saves the current data as `linglot-truoc-khoi-phuc-….tar.gz`, so if you chose the wrong copy, restore that file. After a restore the bot drops unsent messages so nothing goes twice.
