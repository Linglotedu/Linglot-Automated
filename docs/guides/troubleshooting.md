# When something goes wrong

*Tiếng Việt: [Khi có sự cố](../huong-dan/su-co.md) (the Vietnamese guide is the main one)*

Six problems the bot knows how to handle. For each: what you see, what it means, what to do, when to message Tri.

Problems are reported in two places: the dashboard (the **Status** page, yellow ⚠ or red ✖ boxes; the **Maintenance** page, "Recent errors and alerts") and Telegram messages to Tri (🔴 critical, 🟠 needs attention).

**Report a problem to Tri.** For any problem, double-click the **Báo lỗi cho Tri** (Report a problem to Tri) icon on the desktop, then press **Report a problem to Tri**. The bot bundles 3 days of logs and the computer's state (no messages, keys or passwords). If the page says it was sent by e-mail, you are done; otherwise press **Download the problem report** and send the file `linglot-bao-loi-….zip` (in Downloads) to Tri over Zalo, with a screenshot of the Status page.

## 1. The bot is not running, the dashboard does not open

**What you see.** The browser cannot reach the page; or a red box **"The bot needs checking"**, a yellow box **"The bot is starting"**; perhaps a 🔴 message **"The Linglot bot keeps failing"**.

**What it means.** The bot is stopped, restarting or updating. When it stops, the computer starts it again after a few seconds to a few minutes. "Keeps failing" means it stopped several times in 30 minutes; right after an update the bot goes back to the previous version by itself.

**What to do.**

1. Check that the computer is on and not asleep.
2. Wait 5 minutes and open it again from the icon (do not type the address). Still "starting" after 10 minutes: message Tri.
3. Still not opening: restart the computer **once**. The bot starts with it.
4. A red box "The bot needs checking": press **Report a problem to Tri**.

**When to message Tri.** It still does not open after a restart; a "keeps failing" message; a red "The bot needs checking" box.

## 2. Zalo signed out or taken over

**What you see.** A red box **"Zalo: needs signing in again"** or **"Zalo: disconnected"**; or a 🔴 message **"The bot's Zalo stopped: the account is in use somewhere else"** or **"Cannot connect to Zalo"**.

**What it means.**

- "In use somewhere else": someone signed in to the Linglot account in Zalo for PC or Zalo Web elsewhere. The bot steps back instead of fighting for it, because Zalo may lock an account that goes back and forth. Waiting messages stay queued.
- "Needs signing in again": the session expired; a QR code must be scanned.
- "Disconnected" alone: usually a shaky network; the bot reconnects by itself (every 20 minutes with the saved session). After 20 minutes Tri gets an alert.

**What to do.**

1. If it is in use elsewhere: sign the Linglot account out there (Zalo PC, Zalo Web on another computer).
2. Open the **dashboard**, press **Zalo**. If there is a **Sign in again** button, press it. The bot tries the saved session first and shows a QR code only if that fails.
3. Scan the QR code **once** with Zalo on the Linglot account's phone and confirm. When the page says "Signed in", you are done.
4. Pressed and still not working: use **Scan a new QR code**.

No **Sign in again** button means the bot is reconnecting or a QR code is already shown: wait, or scan that one. If the page says "No network", check the Internet. **Do not** press, scan or restart many times in a row: QR codes are limited to 1 every 2 minutes and 5 a day, and Zalo may block too many.

**When to message Tri.** Taken over a second time in a day; Zalo still red after these steps; a "Cannot connect to Zalo" message.

## 3. An update failed and the bot went back to the old version

**What you see.** A 🔴 message **"The update failed; the old version is back"**, or a red box **"Errors after the recent update"** on the Maintenance page.

**What it means.** The new version did not run well, so the bot went back by itself; no data is lost and the faulty version will not be installed again. The red box means the new version runs but a scheduled job failed.

**What to do.**

1. The bot went back by itself: nothing to do; do not update again, wait for the fix.
2. A red box and the bot does not work as before: press **Go back to the previous version** (see [Updates](updates.md)).

**When to message Tri.** Always. **At once** for "No good version is running" or "Could not stop the old bot".

## 4. AI does not answer

**What you see.** A 🟠 message **"Cannot reach the AI"**, a yellow box **"AI: no key yet"**, or a 🟠 message **"AI costs are close to the limit"** (80 % of Tri's limit used; ask Vinh in the control group how much was spent).

**What it means.** The bot cannot reach the AI service: a wrong or expired key, an outage, or the month's money is used up. Exact commands and scheduled messages still run; Vinh cannot chat or mark work.

**What to do.**

1. Open **Settings** and look at the AI key line.
2. "none" or "cannot be read — enter it again": paste the key Tri sent and press **Save key**.
3. "saved": wait a few hours; outages usually pass.

**When to message Tri.** A cost message; AI down for more than a day; a new key is needed.

## 5. The disk is full or the backup does not run

**What you see.** A yellow box **"Backup: old"** or **"Backup: none yet"**; an alert that the scheduled job **nightly-backup** was paused; or a 🔴 message **"The database has an error"**.

**What it means.** The bot backs up every night at 02:30. An old backup usually means the computer was off or asleep then, or drive C: has less than 2 GB free. "The database has an error" means the daily check found damaged data; the backups are still there.

**What to do.**

1. Open **Maintenance** and press **Back up now**. "Backed up" means it is fine.
2. If it fails: open **File Explorer** → **This PC** and look at the free space on **C:**. Under 2 GB: empty the Recycle Bin and delete large personal files you do not need. **Never** delete anything in `C:\Linglot`.
3. Press **Back up now** again, then under **Paused jobs** press **Run again** on the **nightly-backup** line. For any other paused job, ask Tri before pressing.
4. Keep the computer on overnight.

**When to message Tri.** Backup still fails after freeing space; "The database has an error" (do not restore by yourself); a job pauses again after **Run again**.

## 6. The bot does not send a message you are waiting for

**What you see.** You wait for the bot to answer or send something, and nothing appears in Zalo.

**What it means.** Usually the bot holds it on purpose:

- **Vinh has not started**, or not for that class: messages are only drafts. Tell Vinh in the control group to start, or press **Start** on the **Features** page.
- **The feature is in "draft" or "needs approval"**: see the **Features** page; an approval waits for the management to answer the #A code and expires after 24 hours.
- **Trial phase**: the bot sends only to the test group.
- **Quiet hours**: there are none unless someone set them under Settings; then messages to groups with parents or students are kept until they end.
- **A group nobody has placed** (see the bottom of the **Status** page): add one of the centre's teachers to it, or tell Vinh whose group it is and which class.
- **That family was told to stop**: ask Vinh to message that family again.
- **Zalo is disconnected**: messages wait and go once it reconnects (section 2).
- **Zalo blocks sends**: a red light "Sending: everything stopped". The bot stops everything to keep the account from being locked and tries again after 30 minutes. Do not send to many groups by hand; tell Tri.
- **The computer clock is wrong**: the bot holds family messages. Windows **Settings** → **Time & language** → **Sync now**.
- **The bot stopped mid-send**: it **never** resends a message it is unsure about, because one missing message is better than a duplicate. Check the group; if it is not there, ask Vinh again.

**What to do.** Open the **Status** page (or ask Vinh for the status in the control group) and the **Features** page, and compare with the list above.

**When to message Tri.** Nothing above explains it, or a message that should have gone is more than an hour late. Press **Report a problem to Tri** and say which message you expected and when.
