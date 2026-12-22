# Moving the bot to another computer

*Tiếng Việt: [Chuyển bot sang máy tính khác](../huong-dan/chuyen-may.md) (the Vietnamese guide is the main one)*

Use this when the bot should run on a new computer, for example because the old one is broken or slow. The data, the keys and the Zalo session all move with it. You can do it yourself on the dashboard; tell Tri first so Tri can keep an eye on it.

**The order matters.** The old bot must have stopped completely before the new one runs. If two computers are signed in to one Zalo account, Zalo may lock it.

## What you need

- The new computer: Windows 10 (version 2004 or later) or Windows 11, Internet, at least 5 GB free.
- A USB stick.
- A **move password** of your own, at least 8 characters. Write it down: **without it the move file cannot be opened**.

## Step 1: Make the move file (old computer)

1. Open the **Bảng điều khiển Linglot** (Linglot dashboard), press **Maintenance**, open **Move the bot to another computer**.
2. Type the password in both password boxes and `MOVE` in the confirmation box.
3. Press the red **Move computer** button. The page says "The move file is made. The bot has stopped on this computer."

From now on the old bot has **stopped for good** and does not start again, not even after a restart. If the page says the move failed, the old bot still runs normally: press **Report a problem to Tri** and message Tri.

## Step 2: Take the file away (old computer)

1. Press **Download the move file**. The file `linglot-move-….lglbk` goes to **Downloads**.
2. Copy it to the USB stick.
3. Back on the page, press **Switch the bot off for good on this computer**, type `COPIED` when asked, and press the button again. After that the old computer's dashboard no longer opens: that is normal.

If you closed the page before downloading, open the dashboard again from the icon; the download page is still there. If the page says **"The bot on this computer is still running"**: do not restart the computer or install on the new one; take a screenshot and message Tri at once.

## Step 3: Install Linglot on the new computer

Follow the [installation guide](installation.md), steps 1 to 4, with two differences:

1. At "[3/9] Khoa bi mat... / Secret keys...", **press Enter to skip all three keys**: they come from the old computer.
2. **Do not scan a Zalo QR code**: the Zalo session comes over too.

## Step 4: Bring the data into the new computer

1. Plug in the USB stick, open the dashboard on the new computer, press **Maintenance**.
2. Under **Receive the data from the old computer**, choose `linglot-move-….lglbk` on the stick, press **Upload the move file** and wait until the page says it is uploaded.
3. Open **Restore from a backup**, choose the file `linglot-move-tai-len-…`, type the move password, type `RESTORE`, press the red **Restore** button.
4. Wait; do not press again. The page says **Restored** and the bot restarts; after about 1 minute press **Open the dashboard again**. Still not opening after 10 minutes: restart the computer once.

"Wrong password or a damaged file": nothing changed; wait 1 minute, open the dashboard again, check the password and redo step 3. "This is not a Linglot machine-move file…": you picked the wrong file.

## Step 5: Check the new computer

1. **Status** page: the Zalo line says "connected". If it says "needs signing in again", press **Zalo** and scan the QR code **once**.
2. **Settings** page: the keys say "set"; the control group, the test group and the management are as on the old computer.
3. **Features** page: every feature is at the same level as before.
4. Send Vinh a line in the control group to make sure he answers.

## After the move

- Tri removes Linglot from the old computer once the new one runs well.
- The `.lglbk` file holds all the data (encrypted). After a few good days on the new computer, delete it from the USB stick and from the old computer's Downloads.

**The old computer is dead and cannot do step 1.** Tri restores an ordinary backup on the new computer. It does not bring the Zalo session; scan the QR code on the **Zalo** page only once you are sure the old bot is off for good.

**When to message Tri.** Uploading or restoring still fails after one more try; Zalo will not sign in after one scan; the new computer is missing keys or has the wrong groups.
