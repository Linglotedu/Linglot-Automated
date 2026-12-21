# Installing Linglot on a computer

*Tiếng Việt: [Cài đặt Linglot trên máy tính](../huong-dan/cai-dat.md) (the Vietnamese guide is the main one)*

This guide walks you through installing the Linglot bot on a Windows computer, one step at a time. Each step names the buttons exactly as they appear on screen. The black installer window shows every message twice, first in Vietnamese without accents (an old Windows console cannot draw them) and then in English, on one line or on two lines. This guide quotes the English half.

The whole installation takes about 15 to 30 minutes. If it stops part-way, just run it again from the start: the installer can be run many times and keeps the existing data.

## Quick setup

### On a Windows computer

1. Run the installer (steps 1 to 4 below). Press Enter to skip any key you do not have yet.
2. The dashboard opens by itself on the **First-time setup** page, four steps in order:
   1. **Sign in to Zalo**: scan the QR code shown right on the page with the Linglot account's Zalo.
   2. **Choose the control group** (required) and the test group (optional), press “Save the groups”. The first choice needs no CHANGE typed. Then tick who is management and press **Save the management**.
   3. **Alerts on Telegram** (optional): paste the two keys Tri sends and press **Save and send a test**; or press **Skip this step**.
   4. **Finish**: set a dashboard password if you want to open it from another computer (optional), then press **Open the Status page**.
3. Done. To see the steps again, go to **Settings** and press **Open “First-time setup” again**.

Password: once one is set, open the dashboard in any browser that can reach the computer and sign in with it (it lasts 30 days). The desktop icon still opens the dashboard without a password, but only on that computer. Forgot the password: on the bot's own computer, press **Forgot the password?** on the sign-in page (that page does not open from elsewhere); Tri runs the admin reset-password command there for a one-time code, good for 15 minutes. On a server, see below.

### On a server (Docker)

This part is for Tri or whoever runs the server. On a Linux server with Docker, in the source folder:

```
cp docker-compose.yml /srv/linglot/ && cd /srv/linglot
LINGLOT_ADMIN_PASSWORD='a-long-password' docker compose up -d --build
```

- All data (database, configuration, keys, Zalo session, logs, backups) lives in the container's `/data` volume.
- The dashboard opens to the network only once a password is set; without one it listens inside the machine only and raises an alert. The `LINGLOT_ADMIN_PASSWORD` variable is used only for the first start (remove it afterwards); or set one with `docker compose exec -it linglot node /app/bot.mjs admin set-password` (typed twice, not shown; or two lines on stdin, never on the command line). Forgot the password on a server: run that command again.
- By default port 47800 is open to the server itself only (127.0.0.1). For access from elsewhere, put a reverse proxy with HTTPS (Caddy, nginx) in front, put the domain in `LINGLOT_ADMIN_HOSTS` and the proxy's address in `LINGLOT_TRUSTED_PROXIES`.
- Secrets are encrypted with the key in `/data/config/secrets.key` (made by itself), or with the `LINGLOT_SECRETS_KEY` variable so the key is not in the data volume (losing that variable loses the stored keys).
- Updating: get the new code (`git pull`), then `docker compose build` and `docker compose up -d`. The update buttons on the Maintenance page are not used in Docker.
- Then open the dashboard, sign in and go through the **First-time setup** page as on Windows.

## What you need

- A computer with Windows 10 (version 2004 or later) or Windows 11, an Internet connection, and at least 5 GB of free disk space.
- The computer plugged in and left on day and night. The installer turns off sleep while on mains power.
- A Windows account with administrator rights. When Windows asks "Do you want to allow this app to make changes to your device?", press **Yes**.
- A phone signed in to the Linglot account's Zalo (to scan the QR code at the end).
- Three "keys" Tri sends you over Zalo, each in its own message. A key is like a private password that lets the bot use a service. Telegram is a messaging app like Zalo; the bot uses it to tell Tri when something goes wrong.
  1. **Gemini AI key** (Khoá AI Gemini): lets the bot use Google's artificial intelligence (AI). It looks like a run of about 40 to 55 letters and digits that starts with `AIza` or `AQ.`.
  2. **Telegram bot token** (Mã bot Telegram): lets the bot send alerts through Telegram. It looks like digits, a colon, then a long run of letters and digits, for example `1234567890:AAE…`.
  3. **Telegram chat ID** (Mã cuộc trò chuyện Telegram): says who gets the alerts (usually Tri). Just a number, for example `123456789`.

  These only show the shape; they are not real keys. Copy each one exactly from Tri's message, with no added spaces.

  If a key is missing, just press Enter during installation to skip it; you can enter it later (see step 6).

GitHub is the website where Tri keeps the source code and the Linglot releases. You do not need a GitHub account or a "GitHub token" (a key for private pages): the Linglot releases are public, anyone can download them.

## Step 1: Download the installer

1. Open the browser and go to https://github.com/linglotedu/Linglot-Automated/releases/latest
2. Under **Assets** (the attached files), click **Linglot-CaiDat.zip** to download it.
3. Open the **Downloads** folder, right-click **Linglot-CaiDat.zip** and choose **Properties**. If there is an **Unblock** box at the bottom, tick it and press **OK**. If there is no such box, skip this.
4. Right-click **Linglot-CaiDat.zip**, choose **Extract All…**, then press **Extract**.

You must extract the whole folder. If you open a file inside the zip directly, the installer says "Please extract (Extract All) the whole Linglot-CaiDat.zip first, then double-click \"Cai dat Linglot.cmd\" again." (it shows the same sentence in Vietnamese above it). In that case, do step 4 again.

## Step 2: Run the installer

1. Open the extracted folder and double-click **Cai dat Linglot.cmd**.
2. Windows may show a blue box **"Windows protected your PC"**. This is a general warning for newly downloaded programs, not a virus. Click **More info**, then press **Run anyway**.
3. Windows asks whether to allow changes to the device: press **Yes**.
4. A black window opens and works through 9 steps, from "[1/9] Kiem tra may... / Checking the computer..." to "[9/9] Cho bot khoi dong va tao bieu tuong tren man hinh nen... / Waiting for the bot to start and making the desktop icons...". Leave it running. When you reinstall on a computer that already has Linglot, the window says "DO NOT CLOSE THIS WINDOW": the bot pauses while files are copied; wait until the window says it has finished. If you close it by mistake, the bot still starts again by itself after a few minutes.

If a second window opens and says "Trinh cai dat dang chay o mot cua so khac... / The installer is already running in another window", close that second window and use the first one.

If you pressed **No** at the permission question, the window says "... / Linglot needs administrator rights to install. Double-click \"Cai dat Linglot.cmd\" again and choose \"Yes\" when Windows asks." Double-click the file again and choose **Yes**.

## Step 3: Enter the three keys

At step "[3/9] Khoa bi mat... / Secret keys...", the window asks in turn:

```
  Khoa AI Gemini / Gemini AI key
  (Enter de bo qua / Enter to skip; chu khong hien khi go / nothing shows as you type):
  Ma bot Telegram (de bao dong khi bot ngung) / Telegram bot token (for alerts when the bot stops)
  (Enter de bo qua / Enter to skip; chu khong hien khi go / nothing shows as you type):
  Ma cuoc tro chuyen Telegram nhan bao dong / Telegram chat ID that receives the alerts
  (Enter de bo qua / Enter to skip; chu khong hien khi go / nothing shows as you type):
  Duong dan kiem tra tu xa (healthchecks.io), khong bat buoc / Remote check URL (healthchecks.io), optional
  (Enter de bo qua / Enter to skip; chu khong hien khi go / nothing shows as you type):
```

That is: the Gemini AI key, the Telegram bot token (for alerts when the bot stops), the Telegram chat that receives the alerts, and the optional remote check URL. "Enter to skip" means you may press Enter to leave a key empty.

1. Copy the key (select it, then Ctrl+C) from Tri's message.
2. Right-click in the black window to paste (or press Ctrl+V). **Nothing appears on screen**: that keeps the key secret, it is not an error.
3. Press Enter. The window says "Da luu. / Saved."
4. Do the same for the other two keys. Press Enter to skip any key you do not have yet: the window says "Bo qua: chua luu khoa nay. / Skipped: this key was not saved."

If you paste a key into the wrong prompt (for example the Telegram bot token into the Gemini one), the window says "This looks like the Telegram bot token, not the Gemini AI key. Not saved." and asks that prompt again. Paste the right key; the wrong one is not stored.

The fourth prompt, the **remote check URL**, is optional: enter it only if Tri sent you a link starting with `https://hc-ping.com/`. Otherwise press Enter.

The keys are stored encrypted on the computer; nobody can read them back, not even on the dashboard.

### What the remote check is

When the computer is off, asleep or offline, or the Linglot service is stopped, the bot itself cannot tell anyone. The remote check covers that: every 5 minutes, while the bot runs normally, the computer sends an "alive" signal to the healthchecks.io service. When the signals stop (the computer is off, the bot stopped, or Zalo has been disconnected for more than 20 minutes), healthchecks.io itself tells Tri. Tri sets up that alert (by e-mail or Telegram) on the healthchecks.io site; you do not need to do anything else. The URL is a secret like the other keys: enter it at this step or on the dashboard, **Settings** (Cài đặt), row "Remote check URL (healthchecks.io)". When it is saved, the bot sends one test signal and shows the result.

If you reinstall on a computer that already has Linglot, the window says "da co, Enter de giu nguyen / already set, Enter keeps it": press Enter to keep the old key.

## Step 4: Wait for the installation to finish

The installer downloads the newest Linglot release, checks it, copies it to `C:\Linglot`, installs the background service and creates three desktop icons:

- **Bảng điều khiển Linglot** (Linglot dashboard): the page to see and control the bot.
- **Cập nhật Linglot** (Update Linglot): opens the update section directly.
- **Báo lỗi cho Tri** (Report a problem to Tri): opens the problem-report button directly.

Just before the last line, the installer sends one test message to Tri's Telegram with the two Telegram keys and says how it went: "A test message was sent to Telegram…" means it worked. If you see "The test message to Telegram FAILED…", a Telegram key is wrong: tell Tri, then enter both keys again on the dashboard, **Settings** (Cài đặt), and press **Send a test alert** (Gửi thử báo động). The window also lists the keys still missing and what does not work without them.

At step 9 the window says "Dang cho bot khoi dong... / Waiting for the bot to start..." and waits up to a few minutes. If the bot cannot run, the window says "Bot khong khoi dong duoc. Ly do: / The bot could not start. Reason:" with the reason, then "Cai dat chua xong. / The install did not finish." Send Tri a screenshot. If it says "Files and service are installed, but the bot has not answered yet", wait a few minutes and double-click "Bang dieu khien Linglot" (the dashboard icon); if the page still does not open, send Tri a screenshot.

When you see **"Cai dat xong. / The install is finished."**, the window continues with "Viec tiep theo: dang nhap Zalo cho bot... / Next: sign the bot in to Zalo". The dashboard usually opens in the browser by itself. Press any key to close the black window.

If the window says **"Cai dat chua xong. / The install did not finish."**, read the reason in the two lines right after it (Vietnamese, then English). The usual ones:

- "The computer cannot reach the Internet...": no Internet; check the network and run it again.
- "The disk has only ... GB free; at least 5 GB is needed.": not enough disk space; free some and run it again.
- "Windows 10 version 2004 ... or newer is needed": Windows is too old; update it first.

You can run the installer again at any time. If it still fails, send Tri a screenshot of the black window.

## Step 5: Sign the bot in to Zalo

The installer does not sign in to Zalo; you do it on the dashboard. By default the page shows **Song ngữ** (bilingual): every Vietnamese text has the English in small grey type under it. To see only one language, click **Tiếng Việt** or **English** in the top right corner.

1. Double-click the **Bảng điều khiển Linglot** icon on the desktop (if the page has not opened by itself).
2. Press **Zalo** in the menu at the top.
3. The page shows a red box **"Scan the QR code"**, three steps and a large QR code. If it says "Waiting for the QR code from Zalo", wait a few seconds: the page reloads every 5 seconds.
4. On the phone, open the Linglot account's Zalo and tap the QR-scan icon (in the search box or under Personal).
5. Scan the code on the screen, then confirm the sign-in on the phone.
6. Wait a few seconds. The page turns into a green **"Signed in"** box that says "No QR code needed."

![The Zalo page when the bot is signed in](../images/dashboard-zalo.png)

The Zalo page shows one of three things:

- A green "Signed in" box: done, nothing to do.
- A red "Scan the QR code" box with a code: scan it as above. When a code expires the page replaces it.
- A red "Zalo disconnected" box with the reason, for example "The connection to Zalo was lost; the bot is reconnecting by itself.": wait a few minutes; the bot tries again and the page shows no button meanwhile. If the Zalo line is still red once the page shows **Sign in again** (after about 20 minutes without a connection, or after a takeover), press that button. The bot first tries the saved session, and only shows a QR code to scan if that fails.

Important:

- Scan **once**. Do not scan again and again during the day: Zalo may get suspicious and lock the account.
- Do not sign in to the Linglot account on Zalo for desktop (Zalo PC) or Zalo Web on another computer at the same time. If two places fight over one account, the bot stops by itself to keep the account safe (see [When something goes wrong](troubleshooting.md), section 2). Zalo on the phone works as usual.
- If the page says "The QR code expired several times without being scanned, so the bot stopped making new ones.", press **Sign in again** right under that box: a new QR code appears in a few seconds. Every new QR code the bot makes (including the ones it makes on its own at start-up) counts: at most 1 every 2 minutes and 5 an hour, even across a restart (so Zalo does not block it). Right after a new QR code, the line under the button says "If a new QR code is needed, it made one recently and must wait until …"; if the bot has to wait, the page says "The bot signed in several times just now, so it waits until … to make a new QR code". If it still does not work, message Tri.

## Step 6: Choose the groups and the people

Once Zalo is signed in, press **Settings** in the menu. At the top, three buttons jump to its three parts: **Keys**, **Groups and people**, **Advanced**. From top to bottom:

1. **Keys and passwords**: first the four keys every computer needs (the Gemini AI key, the two Telegram keys, the remote check URL). One line per key, saying "set" (with when) or "not set". To enter a missing key, paste it into the box and press **Save key** (or **Replace key** if one is already there). The box is always empty after saving; that is normal. The other keys (spare AI keys, e-mail, Google, GitHub, the off-site backup password) sit in the folded line "Other keys (optional)": do not open it; it is only for when Tri says so. If a key in there is unreadable, the fold opens by itself and says "a key is unreadable".
2. **Groups and people**:
   1. **Control group and test group**:
      1. In **Control group**, choose the Zalo group the management uses to give the bot commands (the bot's messages call it "nhóm điều hành"). Each group shows its number of members and the kind of group the bot takes it to be, for example "Testing ground (3 members, test group)". Main class groups, students' private groups and 1-1 groups are not in the list: groups with parents and students can never be chosen here.
      2. In **Test group**, choose the group "Testing ground".
      3. Type `CHANGE` (or `THAY DOI`) in the confirmation box, then press **Save both groups**. The page names the two groups and their members, for example "Saved: control group “Điều hành” (3 members), test group “Testing ground” (3 members). They apply at once." Check the names: if one is wrong, choose again and save again.
   2. **People and roles**: the members of the control group. Being in the group gives nobody any right: tick **is management** for the people who may give commands and approve messages, then press **Save roles**. While nobody is ticked, the page says "Nobody is management yet…". Someone who holds the role but is not in the control group (they left, or the group was changed) still shows at the end of the table, marked "no longer in the control group": untick and press **Save roles** to take the role away. When the control group changes, the page names such people.
   3. **Administrators**: view only; each person's name with their Zalo ID small beside it ("name not known" when the bot has not seen them write yet).
3. **Advanced**: the folded lines **Change settings** (all of the bot's settings, one folded line per area), **Settings changed on this computer** (0 right after installation) and the history of changes. Nothing to change here during installation; ask Tri before changing anything. How to change things is in [Using Linglot every day](daily-use.md).

![The Settings page: Keys, Groups and people, Advanced](../images/dashboard-settings.png)

The group list comes from Zalo, so Zalo must be signed in first. If the page says "The group list could not be read from Zalo (perhaps not signed in)…", do step 5 again.

## Step 7: Final check

1. Press **Status**.
2. The bold line at the top should be "Everything is running well." or "Everything runs; … need(s) attention."
3. The line "Zalo: connected" has a ✔.

Right after installation, "Backup: none yet" with a ⚠ is normal: the bot backs up by itself at 02:30 tonight. To have one now, go to **Maintenance** and press **Back up now**.

Features that only write to the management ("Control room", "Group registry", "Automatic maintenance") start at the **automatic** level, so the bot answers commands in the control group straight away. A feature that writes to families or staff starts at **drafts**: the bot only writes drafts and sends nothing to them yet. To start everything at once, say "Vinh bắt đầu đi" (`Vinh start`): see [Going live](going-live.md).

## Other guides

- [Using Linglot every day](daily-use.md)
- [Updating, and going back to the previous version](updates.md)
- [When something goes wrong](troubleshooting.md)
- [Asking for a fix or a new feature](feature-requests.md)
- [Moving the bot to another computer](moving-computers.md)

---

> **For Tri (skip this part)**
>
> Instead of typing the three keys, they can be read from a `.env` file: open Command Prompt in the extracted folder and run
> `"Cai dat Linglot.cmd" --import-keys keys.env`. Names read: `GEMINI_API_KEY` or `AI_GEMINI_KEY`,
> `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`; other names are ignored. The installer reminds you to delete that file right
> after installing (from the Recycle Bin too). Other options: `--github-token` (private releases only), `--reset-untrusted-root`.
