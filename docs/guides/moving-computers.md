# Moving the bot to another computer

*Tiếng Việt: [Chuyển bot sang máy tính khác](../huong-dan/chuyen-may.md) (the Vietnamese guide is the main one)*

Use this when the bot should run on a new computer, for example because the old one is broken or slow. All the data, the keys and the Zalo session move with it, so you usually do not have to enter the keys again on the new computer.

You can do the whole move yourself on the dashboard: download the move file on the old computer, copy it to a USB stick, then upload it on the new one. Tell Tri before you start so he can keep an eye on it.

**The order matters a lot.** The old bot must have stopped completely before the new one runs. If two computers are signed in to one Zalo account at the same time, Zalo may lock the account.

## What you need

- The new computer: Windows 10 (version 2004 or later) or Windows 11, an Internet connection, at least 5 GB of free disk space.
- A USB stick, or another way to copy a file from the old computer to the new one.
- A **move password** of your own choosing, at least 8 characters. Write it down and keep it safe: **without it the move file cannot be opened**.

## Step 1: Make the move file (old computer)

1. On the old computer, open the **Bảng điều khiển Linglot** (Linglot dashboard) and press **Maintenance**.
2. Under **Move to another computer**, click **Move the bot to another computer** to open it.
3. Read the red line: the bot makes an encrypted file with all data and keys, then stops and never runs on this computer again.
4. **Password for the move file (at least 8 characters)**: type the password.
5. **Enter the password again**: type the same password again.
6. **Type MOVE (or CHUYEN MAY) to confirm**: type `MOVE`.
7. Press the red **Move computer** button.
8. The page says "The move file is made. The bot has stopped on this computer." and shows the page **The move file is made**.

From now on the bot on the old computer has **stopped for good**: it neither receives nor sends, and it does not start again by itself, not even after a restart. The dashboard on the old computer only shows this page, so you can take the file.

If the page shows an error:

- "The confirmation word MOVE (or CHUYEN MAY) was not typed, so nothing was moved.": type the word correctly.
- "The two passwords are not the same.": type both password boxes again.
- "The move failed. Press “Report a problem to Tri”.": the old bot is still running normally; press **Report a problem to Tri** and message Tri.

## Step 2: Take the file away (old computer)

1. On the page **The move file is made**, press **Download the move file**. The browser saves a file named like `linglot-move-….lglbk` in **Downloads**. The page shows its name and size.
2. Plug in the USB stick, open **Downloads** and copy `linglot-move-….lglbk` to the stick.
3. Once it is copied, go back to the page and press **Switch the bot off for good on this computer**. The page asks **"Is the move file copied to a USB stick?"**: type `COPIED` (or `DA CHEP`) and press **Switch the bot off for good on this computer** again. The page says "Switching the bot off for good on this computer". From then on the dashboard on the old computer will not open any more; that is normal.

The button does nothing until the file has been downloaded whole: the page says "The move file has not been downloaded…" (or "The move file is still downloading…"); download it first.

If you closed the page before downloading: open the dashboard again from the icon; it stays on **The move file is made** until you press **Switch the bot off for good on this computer**. If the old computer was restarted before you downloaded the file, the dashboard still opens and shows **The move file is made** so you can download it (the old bot still does not run). The file is encrypted with the move password.

If the page says **"The bot on this computer is still running"**: do not restart the computer and do not install the bot on the new one; take a screenshot and message Tri at once.

## Step 3: Install Linglot on the new computer

Follow the [installation guide](installation.md), steps 1 to 4, with two differences:

1. At step "[3/9] Khoa bi mat... / Secret keys...", **press Enter to skip all three keys**: they come over from the old computer.
2. **Do not scan a Zalo QR code** on the new computer. The Zalo session comes over too.

## Step 4: Bring the data into the new computer

1. Plug the USB stick into the new computer. Open the **Bảng điều khiển Linglot** on the new computer and press **Maintenance**.
2. Under **Receive the data from the old computer (on the new one)**, in **Machine-move file**, click to choose a file and pick `linglot-move-….lglbk` on the USB stick.
3. Press **Upload the move file**. The line under the button says "Uploading, do not close the page…". When it is done, the page reloads and says "The machine-move file is uploaded (…)".
4. Click **Restore from a backup** to open it.
5. **Backup**: choose the file `linglot-move-tai-len-…` (the one just uploaded).
6. **The backup's password (if any)**: type the move password.
7. **Type RESTORE (or KHOI PHUC) to confirm**: type `RESTORE`.
8. Press the red **Restore** button.
9. The button greys out and says "Working; do not close the page or press again." Wait; do not press again.
10. The page says **Restored** and names the file that keeps the data from just before. The bot restarts by itself; wait about 1 minute, then press **Open the dashboard again**. Meanwhile the dashboard says "The bot is restarting", which is normal. If the dashboard still does not open after 10 minutes, restart the computer once.

If the page says **The restore failed** ("wrong password or a damaged file. The current data has not changed."), wait about 1 minute, press **Open the dashboard again**, check the password and start again from step 4 of this section. If you forgot the password, the page says "Nothing was restored: this file needs its password…" at once and the bot does not stop; enter the password and press again.

If step 3 says "This is not a Linglot machine-move file (.lglbk)…", you picked the wrong file: choose the right `linglot-move-….lglbk`.

## Step 5: Check the new computer

1. Open **Status**. The **Zalo** line should say "Zalo: connected".
2. If Zalo says "needs signing in again": press **Zalo** and scan the QR code **once** (Zalo sometimes treats a new computer as an unknown device). If there is no code, press **Sign in again**.
3. Open **Settings**: the keys say "set"; the control group, the test group and the management are the same as on the old computer.
4. Open **Features**: every feature is at the same level as on the old computer.
5. Type `Status` in the control group to make sure the bot answers (if "Control room" is at the automatic level).

The three desktop icons on the new computer (dashboard, update, problem report) were made by the new computer's installer and work as usual.

## After the move

- Old computer: the bot has stopped. Tri removes Linglot from it once he is sure the new computer runs well.
- The `.lglbk` file on the USB stick and in the old computer's Downloads holds all the data, encrypted with your password. Once the new computer has run well for a few days, delete the file from the USB stick and from Downloads.

**If the old computer cannot do step 1.** When the old computer is dead, Tri can restore an ordinary backup (not a move file) on the new one. Such a backup does not bring the Zalo session over: the page says "The Zalo session was not brought over", so that two computers never run one Zalo account. Scan the QR code on the **Zalo** page only once you are sure the bot on the old computer is off for good (powered off or uninstalled).

**When to message Tri.** When the old computer's page says "No move file"; when uploading or restoring still fails after one more try; when Zalo will not sign in after one scan; when the new computer is missing keys or has the wrong groups.
