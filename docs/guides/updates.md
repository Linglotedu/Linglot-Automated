# Updating, and going back to the previous version

*Tiếng Việt: [Cập nhật bot và quay lại bản trước](../huong-dan/cap-nhat.md) (the Vietnamese guide is the main one)*

When Tri (or a programming assistant) changes the bot, a **new version** is published on Linglot's GitHub page (GitHub is the website where Tri keeps the source code and the bot's releases). The computer **updates itself** every night at 03:00, so usually there is nothing for you to do. You can still update at once with a button, and read the notes to see what changed.

## The nightly automatic update

- Every day at 03:00 (Vietnam time) the computer checks for a new version. If there is one, it installs it with exactly the same steps as **Update now** (see below): back up, test, switch, watch for 5 minutes, and go back to the old version by itself if something is wrong.
- On a day the bot is sending a broadcast, or another update is running, it waits until the next night.
- Tri gets a Telegram message when an update finishes, and an alert when it fails.
- On the **Maintenance** page, section **Update**, the **Automatic update** part has a green label "Automatic update: on" and the line "Every day at 03:00 …". To pause it (for example during an exam week), press **Pause automatic updates**; the label becomes "Automatic update: paused". Press **Turn automatic updates back on** to restart it.
- To change the time: open **Settings**, the **Advanced** part, the folded line **Change settings**, then the folded line **Automatic update**, change "Time of the automatic update (Vietnam time)" (for example to 04:00) and press **Save**. Only do this when Tri agrees.

## Updating now with the button

1. Double-click the **Cập nhật Linglot** (Update Linglot) icon on the desktop. The **Maintenance** page opens.
2. Under **Update**, read the line under "Running version":
   - "State: Có bản mới 2026.12.21-60." (the updater's own words, in Vietnamese): a new version is available; go on to step 3.
   - "Last check for a new version: 14:05 21/12/2026 (25 minutes ago). At that time there was no version newer than 2026.12.20-57.": there was nothing new when it checked. This can be out of date (the computer asks GitHub at most every 10 minutes): reload the page (press F5) after a few minutes, or simply press **Update now**, which checks again at once and installs only if there is a newer version.
   - "No update information yet.": the bot is asking GitHub. Wait a minute, then reload the page (press F5).
3. Press **Update now**.
4. The page asks **"Update now?"**, with a yellow box "The bot will stop, update and start again." and an **Update notes** section: one line per version saying what changed, in Vietnamese and then English. Under them the page says when the last check was; it never claims "the newest version" from old information. Read them through.
5. Press **Yes, update** (or **No, go back** if you would rather not yet).
6. The page says "The update was requested. See its state under Update."

Over the next few minutes, press F5 and watch the State line change (the updater's words, with their meaning):

1. "Đang tải bản …" (downloading)
2. "Đang kiểm tra bản …" (checking)
3. "Đang thử bản …" (testing)
4. "Đang chuyển sang bản …; bot tạm dừng vài phút" (switching; the bot pauses for a few minutes). The dashboard **does not open** for a few minutes now. That is normal: wait, then open it again from the icon.
5. "Đang theo dõi bản … trong 5 phút" (watching the new version for 5 minutes)
6. **"Đã cập nhật lên bản …"** (updated): done.

Before switching, the bot backs up the data. After switching it watches itself for 5 minutes: if the new version does not run, the bot **goes back to the old version by itself** and keeps the data as it was.

![The Maintenance page: Update, Backup and restore, Report a problem](../images/dashboard-maintenance.png)

When you update by hand, pick a quiet time (not when announcements are going out), because the bot stops for a few minutes.

## When an update fails

The State line says what happened, for example:

- "Không kiểm tra được bản mới: không kết nối được với GitHub (kiểm tra mạng rồi thử lại)": the computer has no network. Check the Internet, then press the button again.
- "Bản … không qua bước tự kiểm tra (mã …). Bot vẫn chạy bản …": the new version has an error and the bot still runs the old one. Nothing to do; message Tri.
- "Bản … chạy không ổn (…); đã quay lại bản …. Dữ liệu được giữ nguyên.": the bot went back by itself, keeping the data. Tri also gets the alert "The update failed; the old version is back".
- "Bản … đã được thử trên máy này và không chạy được; chờ bản sau.": that faulty version will not be installed again. Wait for Tri's fix.

Each case is explained in [When something goes wrong](troubleshooting.md), section 3.

## Going back to the previous version

Use this when the bot does not work as before after an update (wrong answers, missing work), even though it did not go back by itself.

In the first 24 hours after an update, if one of the bot's scheduled jobs fails, the Maintenance page shows a red box **"Errors after the recent update"**, with "What to do: If the bot is not working well, press “Go back to the previous version”, then tell Tri."

1. Open **Maintenance** (the **Cập nhật Linglot** icon).
2. Under **Update**, press **Go back to the previous version**.
3. The page asks **"Go back to the previous version?"**: "The bot will stop, switch to the old version and start again.", with a line "The bot goes back from version … to version …" that names where it goes.
4. Press **Yes, go back to the previous version**.
5. Wait a few minutes and open the dashboard again. The State line says "Đã quay lại bản …" (back on version …), and the red box is gone.
6. Message Tri: which version was faulty and what you saw.

Going back to the previous version loses no data. Press it once: pressed again after the rollback has finished, the page says "The bot already runs version …, so it does not go back further." If there is no older version on this computer, the button is greyed out and the page says "There is no older version on this computer to go back to."

After a rollback, the 03:00 automatic update skips the version you left until a newer one comes out (Tri's fix is then installed by itself). To install the version you left again, press **Update now**.

## If you see "Cannot reach the updater"

The grey line "Cannot reach the updater (the bot runs in development mode, not through the launcher). The two buttons below do not work yet." means the bot is running in Tri's test setup, not the official installation. The Update and Go back buttons do not work. Message Tri.

## What is on the Maintenance page

Three buttons at the top jump to **Update**, **Backup and restore** and **Report a problem to Tri**. From top to bottom:

1. **Update**: the running version, the last check for a new version (or the update state), the **Update now** and **Go back to the previous version** buttons, and **Automatic update** (the label "on" or "paused", **Pause automatic updates** or **Turn automatic updates back on**).
2. **Backup and restore**: the **Back up now** button, the table of backups (File, When, Size), the folded **Receive the data from the old computer** (only when moving computers) and the folded "Restore from a backup". The bot backs up every night at 02:30 and keeps the latest 30.
3. **Report a problem to Tri**: a button that makes a bundle of the last 3 days of logs and the computer's state, then **Download the problem report** to send it to Tri over Zalo. It contains no messages, keys or passwords.
4. **Paused jobs**: scheduled jobs the bot paused after repeated errors, with the reason and a **Run again** button (see [When something goes wrong](troubleshooting.md)). Normally it says "No job is paused."
5. **Recent errors and alerts**: the 20 newest alerts (When, Level, Details). The level is "Critical", "Warning" or "Information". Each successful **Send a test alert** also adds an "Information" line.
6. **Move to another computer**: the folded "Move the bot to another computer" (see [Moving the bot to another computer](moving-computers.md)).

Restoring replaces all current data with an older copy; anything after that time is lost. Only do it when Tri says so. Before restoring, the bot keeps the current data as a file `linglot-truoc-khoi-phuc-….tar.gz` in the backup table; if you chose the wrong copy, restore that file the same way. After a restore the bot drops every unsent message and does not catch up on jobs that are past due, so nothing is sent twice; an alert "Restored from a backup" says how many were dropped.
