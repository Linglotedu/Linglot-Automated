# Installing Linglot on a computer

*Tiếng Việt: [Cài đặt Linglot trên máy tính](../huong-dan/cai-dat.md) (the Vietnamese guide is the main one)*

This guide installs the Linglot bot on a Windows computer, one step at a time, with the buttons named as they appear on screen. It takes about 15 to 30 minutes. If it stops part-way, just run it again: the installer can be run any number of times and keeps the existing data. The black installer window shows each message in Vietnamese without accents, then in English; this guide quotes the English.

## Quick setup

1. Run the installer (steps 1 to 4 below). Press Enter to skip any key you do not have yet.
2. The dashboard opens by itself on the **First-time setup** page, four steps in order:
   1. **Sign in to Zalo**: scan the QR code on the page with the Linglot account's Zalo.
   2. **Choose the control group** (required) and the test group (optional), press “Save the groups”, then tick who is management and press **Save the management**.
   3. **Alerts on Telegram** (optional): paste the two keys Tri sends and press **Save and send a test**; or press **Skip this step**.
   4. **Finish**: set a password if you want to open the dashboard from another computer, then press **Open the Status page**.
3. Done. To see the steps again: **Settings**, then **Open “First-time setup” again**.

Once a password is set, the dashboard opens in any browser that can reach the computer (sign-in lasts 30 days). The desktop icon still opens it without a password, but only on that computer. Forgot the password: on the bot's own computer, press **Forgot the password?** on the sign-in page; Tri gets you a one-time code (15 minutes).

### On a server (Docker)

This part is for Tri or whoever runs the server. On a Linux machine with Docker, in the source folder:

```
cp docker-compose.yml /srv/linglot/ && cd /srv/linglot
LINGLOT_ADMIN_PASSWORD='a-long-password' docker compose up -d --build
```

- All data lives in the container's `/data` volume. Secrets are encrypted with `/data/config/secrets.key` (made by itself) or the `LINGLOT_SECRETS_KEY` variable (losing that variable loses the stored keys).
- The dashboard opens to the network only once a password is set. `LINGLOT_ADMIN_PASSWORD` is used for the first start only; set or reset one with `docker compose exec -it linglot node /app/bot.mjs admin set-password`.
- Port 47800 is open to the server itself only. For access from elsewhere: a reverse proxy with HTTPS in front, the domain in `LINGLOT_ADMIN_HOSTS` and the proxy's address in `LINGLOT_TRUSTED_PROXIES`.
- Updating: `git pull`, `docker compose build`, `docker compose up -d` (the update buttons on the Maintenance page are not used in Docker).
- Then open the dashboard, sign in and go through **First-time setup** as above.

## What you need

- A Windows 10 (version 2004 or later) or Windows 11 computer with Internet, at least 5 GB free, plugged in and left on day and night (the installer turns off sleep on mains power).
- A Windows account with administrator rights. When Windows asks "Do you want to allow this app to make changes to your device?", press **Yes**.
- A phone signed in to the Linglot account's Zalo, to scan the QR code.
- Three keys Tri sends over Zalo, each in its own message. A key is like a private password that lets the bot use a service:
  1. **Gemini AI key** (Khoá AI Gemini): lets the bot use AI. About 40 to 55 letters and digits, starting with `AIza` or `AQ.`.
  2. **Telegram bot token** (Mã bot Telegram): lets the bot tell Tri when something goes wrong. Shaped like `1234567890:AAE…`.
  3. **Telegram chat ID** (Mã cuộc trò chuyện Telegram): who gets the alerts. Just a number.

  Copy each exactly from Tri's message. If one is missing, press Enter to skip it and enter it later on the dashboard (step 6).

You do not need a GitHub account: the Linglot releases are public.

## Step 1: Download the installer

1. Go to https://github.com/linglotedu/Linglot-Automated/releases/latest
2. Under **Assets**, click **Linglot-CaiDat.zip** to download it.
3. In **Downloads**, right-click the file and choose **Properties**. If there is an **Unblock** box at the bottom, tick it and press **OK**.
4. Right-click the file, choose **Extract All…**, then press **Extract**.

You must extract the whole folder. If you open a file inside the zip directly, the installer asks you to extract it: do step 4 again.

## Step 2: Run the installer

1. In the extracted folder, double-click **Cai dat Linglot.cmd**.
2. If a blue box **"Windows protected your PC"** appears: it is a general warning, not a virus. Click **More info**, then **Run anyway**.
3. Windows asks to allow changes to the device: press **Yes**. If you pressed **No**, double-click the file again and choose **Yes**.
4. A black window works through 9 steps. Leave it running. On a reinstall it says "DO NOT CLOSE THIS WINDOW": wait until it says it has finished (if you close it by mistake, the bot still starts again after a few minutes).

If a second window says "The installer is already running in another window", close it and use the first one.

## Step 3: Enter the three keys

At step "[3/9] Secret keys...", the window asks in turn for the Gemini AI key, the Telegram bot token, the Telegram chat ID and the remote check URL (optional).

1. Copy the key from Tri's message (Ctrl+C).
2. Right-click in the black window to paste (or Ctrl+V). **Nothing appears on screen**: that keeps the key secret, it is not an error.
3. Press Enter. The window says "Saved." Press Enter alone to skip a key you do not have.

If you paste a key into the wrong prompt, the window says so and asks again; the wrong key is not stored. On a reinstall the window says "already set, Enter keeps it": press Enter to keep the old key. Keys are stored encrypted; nobody can read them back.

### What the remote check is

When the computer is off or offline, or the bot has stopped, the bot itself cannot tell anyone. If Tri sends you a link starting with `https://hc-ping.com/`, enter it at the fourth prompt (or later under **Settings**): every 5 minutes the computer sends an "alive" signal, and when the signals stop that service tells Tri. With no link, press Enter.

## Step 4: Wait for the installation to finish

The installer downloads the newest release, checks it, copies it to `C:\Linglot`, installs the background service and makes three desktop icons: **Bảng điều khiển Linglot** (the dashboard), **Cập nhật Linglot** (updates) and **Báo lỗi cho Tri** (report a problem). It also sends a test message to Tri's Telegram; if it says "The test message to Telegram FAILED…", a Telegram key is wrong: tell Tri, then enter the keys again under **Settings** and press **Send a test alert**.

- **"The install is finished."**: the dashboard usually opens by itself. Press any key to close the black window.
- **"The install did not finish."**: read the reason in the two lines after it (usually no Internet, not enough disk space, or Windows too old), fix it and run the installer again.
- "Files and service are installed, but the bot has not answered yet": wait a few minutes, then open the dashboard icon.

If it still fails, send Tri a screenshot of the black window.

## Step 5: Sign the bot in to Zalo

The page shows **Song ngữ** (bilingual, English small and grey under the Vietnamese) by default; click **Tiếng Việt** or **English** in the top right for one language.

1. Open the dashboard icon (if the page is not open yet) and press **Zalo** in the menu.
2. The page shows a red **"Scan the QR code"** box with a code. If it says "Waiting for the QR code from Zalo", wait a few seconds.
3. On the phone, open the Linglot account's Zalo, tap the QR-scan icon, scan the code and confirm.
4. The page turns into a green **"Signed in"** box.

If the page says **"Zalo disconnected"**: wait a few minutes; the bot reconnects by itself. When the page shows a **Sign in again** button, press it; the bot tries the saved session first and shows a QR code only if that fails.

Important:

- Scan **once**. Scanning again and again in a day can get the account locked by Zalo. That is why the bot makes a new QR code at most once every 2 minutes and 5 times an hour; the page says until when it must wait.
- Do not sign in to the Linglot account on Zalo PC or Zalo Web on another computer at the same time: if two places fight over it, the bot stops by itself (see [When something goes wrong](troubleshooting.md), section 2). Zalo on the phone works as usual.

![The Zalo page when the bot is signed in](../images/dashboard-zalo.png)

## Step 6: Choose the groups and the people

Press **Settings** in the menu. The page has three parts:

1. **Keys and passwords**: the four keys every computer needs, each marked "set" or "not set". Paste a missing key into its box and press **Save key** (the box is empty after saving; that is normal). The folded line "Other keys (optional)" is only for when Tri says so.
2. **Groups and people**:
   1. In **Control group**, choose the Zalo group the management uses to give the bot commands (the bot's messages call it "nhóm điều hành"); in **Test group**, the group used for trying things. Groups with parents or students never appear here. Type `CHANGE` in the confirmation box, press **Save both groups**, and check the names the page reports.
   2. **People and roles**: tick **is management** for the people who may give commands and approve messages, then press **Save roles**. Being in the group gives nobody any right.
   3. **Administrators**: view only.
3. **Advanced**: all of the bot's settings. Nothing to change here during installation; how to change things is in [Using Linglot every day](daily-use.md).

The group list comes from Zalo, so Zalo must be signed in first (step 5).

![The Settings page: Keys, Groups and people, Advanced](../images/dashboard-settings.png)

## Step 7: Final check

1. Press **Status**. The bold line at the top should be "Everything is running well." or "Everything runs; … need(s) attention."
2. The line "Zalo: connected" has a ✔.

Right after installation, "Backup: none yet" with a ⚠ is normal: the bot backs up by itself at 02:30 tonight (or press **Back up now** under **Maintenance**).

The bot answers commands in the control group straight away. Everything that writes to parents, students or teachers is still at **drafts**: the bot writes drafts and sends nothing. To go live, see [Going live](going-live.md).

## Other guides

- [Using Linglot every day](daily-use.md)
- [Updating, and going back to the previous version](updates.md)
- [When something goes wrong](troubleshooting.md)
- [Asking for a fix or a new feature](feature-requests.md)
- [Moving the bot to another computer](moving-computers.md)

---

> **For Tri (skip this part)**
>
> Read the keys from a file instead of typing them: `"Cai dat Linglot.cmd" --import-keys keys.env` (names `GEMINI_API_KEY` or
> `AI_GEMINI_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`; delete the file right after). Other options: `--github-token`, `--reset-untrusted-root`.
