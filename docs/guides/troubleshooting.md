# When something goes wrong

*Tiếng Việt: [Khi có sự cố](../huong-dan/su-co.md) (the Vietnamese guide is the main one)*

This guide covers the six problems the bot knows how to handle. For each one: what you see, what it means, what to do, and when to message Tri.

Problems show up in two places:

- **The dashboard**: the **Status** page (yellow ⚠ or red ✖ boxes) and the **Maintenance** page, "Recent errors and alerts".
- **Telegram alerts** (Telegram is a messaging app like Zalo; the bot uses it to report problems): they go to the Telegram chat entered at installation (usually Tri's). 🔴 means critical, 🟠 means attention. Each alert has the Vietnamese first and then the English (following the control group's **Language** setting); below, only the English is quoted.

**The "Report a problem to Tri" button.** For any problem you can double-click the **Báo lỗi cho Tri** (Report a problem to Tri) icon on the desktop, then press **Report a problem to Tri**. The bot bundles the last 3 days of logs and the computer's state (no messages, keys or passwords).

- If the page says "The problem report was e-mailed to Tri. …", you are done.
- If it says "The problem report is made (…). E-mail is not set up, so press “Download the problem report” below and send the file to Tri over Zalo.":
  1. Scroll down to **Report a problem to Tri**. The line "Latest report: linglot-bao-loi-….zip (… KB, made at …)" is the one just made.
  2. Press **Download the problem report**. The browser saves the file in **Downloads**.
  3. Open Zalo, go to the chat with Tri, press the paper-clip icon, pick `linglot-bao-loi-….zip` from Downloads and send it.

When you message Tri, add a screenshot of the Status page.

## 1. The bot is not running, the dashboard does not open

**What you see.**

- You click the **Bảng điều khiển Linglot** icon and the browser cannot reach the page (for example "127.0.0.1 refused to connect").
- Or the Status page has a red box **"The bot needs checking"**, or a yellow box **"The bot is starting"**.
- There may be a 🔴 Telegram alert **"The Linglot bot keeps crashing"** (the bot keeps starting and stopping again).

**What it means.** The bot is stopped, restarting, or updating. A "watcher" (the launcher) runs alongside the bot: when the bot stops, the watcher starts it again after a few seconds to a few minutes. "Keeps crashing" means the bot stopped several times within 30 minutes; the watcher keeps trying every 10 minutes. If that happens within 24 hours of an update, the bot goes back to the previous version (the one that ran well) by itself, and you get "The update failed; the old version is back" instead.

**What to do.**

1. Check that the computer is on, not asleep, and plugged in.
2. Wait 5 minutes, then open the dashboard again from the icon. If an update was just started, this is when the bot pauses.
3. If the page says "The bot is starting": wait. If it is still like that after 10 minutes, message Tri.
4. If it still does not open: restart the computer **once**. The bot starts by itself when the computer comes back.
5. If the page opens with a red "The bot needs checking" box: press **Report a problem to Tri** on the Maintenance page.

**When to message Tri.** When the dashboard still does not open after a restart; when you get "The Linglot bot keeps crashing"; when there is a red "The bot needs checking" box.

If the browser says "An access code is needed. Open the dashboard with the icon on the desktop.", the bot is running: just open the page from the icon, do not type the address.

## 2. Zalo signed out or taken over

**What you see.**

- A 🔴 Telegram alert **"The bot's Zalo has stopped: the account is in use somewhere else"**, explaining that another session (another computer or browser signed in to the same account) took over the bot's Zalo account twice in 10 minutes, so the bot disconnected to keep the account from being locked.
- Or the Status page has a red box **"Zalo: disconnected"** with the reason "The bot's Zalo account is in use somewhere else (another computer or browser), so the bot disconnected.", or a red box **"Zalo: needs signing in again"**.
- Or a 🔴 Telegram alert **"Could not connect to Zalo"** (the bot could not reach Zalo when it started).

**What it means.**

- "Taken over": someone signed in to the Linglot account on Zalo for desktop or Zalo Web somewhere else. The bot steps back on purpose instead of fighting for the account, because fighting back and forth can get the account locked by Zalo. Meanwhile the bot neither receives nor sends. Waiting messages stay in the queue; only command replies that have waited more than 2 hours are dropped, because an answer that late is no use.
- "Needs signing in again": the bot's Zalo session has expired and a QR code has to be scanned.
- "Disconnected" without a takeover alert: usually just a shaky network; the bot reconnects by itself.

**What to do.**

If the red box says **"Zalo: needs signing in again"**:

1. Press **Open** (or **Zalo** in the menu).
2. Scan the QR code with Zalo on the Linglot account's phone and confirm (as in step 5 of the [installation guide](installation.md)).

If you got **"the account is in use somewhere else"**:

1. Find where the Linglot account is signed in apart from the phone (Zalo PC, Zalo Web on another computer) and sign out there.
2. Open the **dashboard**, press **Zalo**, then press **Sign in again**. The page says "Signing in again has started…" and shows a new QR code after a few seconds.
3. Scan the QR code **once** with Zalo on the Linglot account's phone and confirm. When the page turns to "Signed in", you are done.

**Sign in again** only appears once the bot has stopped trying to reconnect (a takeover, or the QR code expired or failed). While the bot is reconnecting by itself, the page says "The bot is reconnecting by itself; please wait a few minutes." and shows no button; while a QR code is showing, it says "A QR code is showing on the Zalo page; please scan that one.". Every new QR code counts, even across a restart: at most 1 every 2 minutes and 5 an hour (pressing many times in a row can get the account blocked by Zalo). Right after a new QR code, the line under the button says "If a new QR code is needed, it made one recently and must wait until …". If the QR code expired several times ("The QR code expired several times without being scanned…"), also press **Sign in again** as above.

If you only see **"Zalo: disconnected"** without a takeover alert: the bot keeps trying; wait. If the reason is "Waiting for the network.", the computer has no network: check the Internet; once it is back the bot reconnects by itself (it retries the saved session every 20 minutes, no scanning needed). If the connection is lost for more than 20 minutes in a row, Tri gets the 🔴 alert **"Zalo has been disconnected for more than 20 minutes"**, and "Zalo is connected again" once it is back; each outage gets its own alerts. When the Zalo page shows **Sign in again** while the Zalo line is still red, press it: the bot tries the saved session first (the page says "Connecting with the saved session…" or "Connected."), and only shows a QR code to scan if Zalo refuses that session. If the page says "No network yet; the bot will try again by itself.", there is nothing more to press. **Sign in again** can only be pressed once every 2 minutes. If it still does not work, use the second button **Scan a new QR code**: the bot makes a new QR code at once (it counts towards the QR limit) for you to scan.

**Do not** press **Sign in again**, scan QR codes or restart the computer many times in a row. Do it once; if it does not help, message Tri.

**When to message Tri.** When the account is taken over a second time in a day; when you have followed the steps and Zalo is still red; when you get "Could not connect to Zalo".

## 3. An update failed and the bot went back to the old version

**What you see.**

- A 🔴 Telegram alert **"The update failed; the old version is back"**: "Version … did not run well (…), so the bot went back to version …. The data is kept. Tell Tri."
- On the Maintenance page, the State line (written by the updater in Vietnamese): "Bản … chạy không ổn (…); đã quay lại bản …. Dữ liệu được giữ nguyên." (version … did not run well; back on version …; the data is kept).
- Or a red box **"Errors after the recent update"** in the 24 hours after an update (and the 🟠 Telegram alert "Errors after the recent update").

**What it means.** The new version did not run well in its first 5 minutes, so the bot went back to the old one. No data is lost. The faulty version is marked and will not be installed again on this computer. The "Errors after the recent update" box means the new version still runs, but one of its scheduled jobs failed.

**What to do.**

1. If the bot went back by itself: nothing else to do; it runs the old version. Do not update again; wait for Tri's fix.
2. If you see "Errors after the recent update" and the bot is not working as before: press **Go back to the previous version** (see [Updates](updates.md)).

**When to message Tri.** Always, so Tri knows which version is faulty. Message him **at once** if you see "No good version is running" (the bot wanted to go back and could not) or "The old bot could not be stopped" (the bot could not be shut down to switch versions).

## 4. AI does not answer

**What you see.**

- A 🟠 Telegram alert **"AI cannot be reached"**: "The daily AI check failed: … Work that needs no AI runs as usual." (once a day the bot tries the AI, and this time it failed).
- Or the Status page has a yellow box **"AI: no key yet"**.
- Or the 🟠 alert **"AI spending is close to its limit"** (AI spending this day or month, or one feature's own share of the month such as grading's, has reached 80% of the maximum Tri set). To see how much was spent, type `AI spending this month` in the control group.

**What it means.** The bot cannot reach the AI service: the key is wrong or expired, the service is having trouble, or the month's budget is used up. In this phase the group registry and the control room **do not need AI**: commands still work and messages still go out. The bot reports each AI outage once, not every hour.

**What to do.**

1. Open **Settings** and look at the line **Gemini AI key**.
2. If it says "not set" or "unreadable — please enter it again": paste the key Tri sent into the box and press **Save key**.
3. If it says "set": wait a few hours; AI services usually recover by themselves.

**When to message Tri.** When you get "AI spending is close to its limit"; when AI has been down for more than a day; when a new key is needed.

## 5. The disk is full or the backup does not run

**What you see.**

- The Status page has a yellow box **"Backup: old"** (the latest is more than 36 hours old) or **"Backup: none yet"**.
- On the Maintenance page, "Recent errors and alerts" has "A scheduled job was paused" or "A scheduled job could not run" (scheduled jobs are things the bot does by the clock) mentioning **nightly-backup**.
- Or a 🔴 Telegram alert **"The database has errors"** (the database is where the bot keeps everything: groups, students, messages sent).

**What it means.** The bot backs up every night at 02:30. An old backup usually means the computer was off or asleep then, or the disk is nearly full (the bot needs at least 2 GB free). "The database has errors" means the daily check found damaged data; the latest backup is still there.

**What to do.**

1. Open **Maintenance** and press **Back up now**.
   - "Backed up (… MB)." means all is well.
   - "The backup failed. Press “Report a problem to Tri”." means go on to step 2.
2. Check the disk: open **File Explorer**, click **This PC**, and see how much space drive **C:** has left.
3. If it is under 2 GB: empty the **Recycle Bin** and delete large personal files you do not need (videos, old downloads). **Never** delete anything in `C:\Linglot`.
4. Press **Back up now** again.
5. Keep the computer on overnight.

If you got **"The database has errors"**: do not restore anything yourself; message Tri at once.

**A paused scheduled job.** When a scheduled job fails 3 times in a row, the bot pauses it and reports "A scheduled job was paused". Open **Maintenance**, **Paused jobs**: each line has the job, the reason and a **Run again** button. The nightly backup is usually paused because the disk is full: free some space as above, press **Back up now** to be sure, then press **Run again** on the **nightly-backup** line. The page says "Job … is on again. Next run: …". For any other job, message Tri before pressing **Run again**.

**When to message Tri.** When "Back up now" still fails after freeing disk space; when you get "The database has errors"; when a scheduled job is paused again after you pressed **Run again**.

## 6. The bot does not send a message you are waiting for

**What you see.** You are waiting for the bot to answer, send an announcement or post the morning message, and nothing appears in Zalo.

**What it means.** Usually nothing is wrong. The bot deliberately does not send in these cases:

- **The feature is at the "drafts" level**: the bot only writes drafts. See **Features**, the "… drafts" line.
- **The feature is at "needs approval"**: the bot is waiting for someone in the management to answer the #A code in the control group. After 24 hours without an answer the bot says "#A… expired; nothing was sent."
- **The trial phase**: for now the bot only sends to the test group. For class groups it answers "Trial phase: messages go to the test group only. This message was not sent."
- **Quiet hours, 23:30 to 06:00**: the bot sends nothing to groups with parents and students. A message approved late is held until 06:00.
- **A command in the wrong place, or without the right**: the bot only listens for commands in the control group, the test group and direct messages, and only from the management.
- **Zalo is disconnected**: messages wait in the queue and go out once it reconnects; command replies that have waited more than 2 hours are dropped (see section 2).
- **The computer's clock is wrong**: the bot holds messages to parents and students and raises "The computer's clock is wrong".
- **Vinh was not started**: automatic messages are only drafts until you say "Vinh bắt đầu đi" (or press **Start** on the **Features** page). When he was started for some classes only, the others still get drafts.
- **A group Vinh is not sure about**: he sends nothing there (see the bottom of the **Status** page). Add one of the centre's teachers to it, or tell Vinh: "nhóm … là của bạn … lớp …".
- **A family you told him to leave alone**: type `nhắn lại nhà Khôi lớp B1.9`.
- **Zalo blocks sends from the Linglot account**: the **Status** page has a red light "Sending: everything stopped". Zalo refused several messages in a row in at least three different groups, so the bot stopped sending anything to keep the account from being locked. Do not send to many groups by hand from this account; tell Tri. After 30 minutes the bot tries one message to the control group (then less often while it is still refused); once it goes through, the bot sends as usual and Tri gets "Zalo accepts messages again". To send again at once: type `resume sending` in the control group, then approve the #A code shown on the **Status** page.
- **The bot stopped while sending**: there is an alert "Messages were being sent when the bot stopped". The bot does **not** resend messages that may or may not have gone out, because missing one message is better than sending a parent the same message twice.

**What to do.**

1. Type `Status` in the control group, or open the **Status** page. Look at Zalo, the Queue, and the "Trial phase" line.
2. Open **Features**: which level is the feature at, and are there drafts?
3. If it is waiting for approval: answer the #A code (see [Using Linglot every day](daily-use.md)).
4. If there is an alert "Messages were being sent when the bot stopped": check the group to see whether the message arrived. If not, type the command again.
5. If there is an alert "The computer's clock is wrong": open Windows **Settings**, choose **Time & language**, and press **Sync now**.

**When to message Tri.** When none of the cases above explains it; when a message that should have gone out is more than an hour late and the queue is empty. Press **Report a problem to Tri** and say which message you were waiting for and since when.
