# The bot on a Windows PC: install, update, move

*Tiếng Việt: [Bot trên máy Windows](../huong-dan/may-windows.md)*

> Only for a bot that runs on a Windows PC. For a bot on a server, Tri follows [Running on a server](../server.md).
>
> **Never let two computers run one Zalo account**: Zalo may lock it. The old bot must be off for good before the new one runs.

See: [Installing](#installing), [Updating](#updating), [Moving to another computer](#moving-to-another-computer).

## Installing

It takes about 15 to 30 minutes. If it stops part-way, run it again: existing data is kept.

**You need**: Windows 10 (version 2004 or later) or 11, administrator rights, Internet, 5 GB free; the computer plugged in and left on day and night. A phone signed in to the Linglot account's Zalo. The keys Tri sends; press Enter to skip a missing one and enter it later on the **Settings** page.

### Running the installer

1. Go to https://github.com/linglotedu/Linglot-Automated/releases/latest and, under **Assets**, click **Linglot-CaiDat.zip**.
2. Right-click the downloaded file, choose **Properties**. If there is an **Unblock** box, tick it, then press **OK**.
3. Right-click again and choose **Extract All…**. In the extracted folder, double-click **Cai dat Linglot.cmd**.
4. If "Windows protected your PC" appears, click **More info**, then **Run anyway**. When Windows asks for permission, press **Yes**.
5. The black window asks in turn for the Gemini AI key, the Telegram bot token, the Telegram chat ID, and the remote check URL (optional; it tells Tri when the computer is off or offline). Right-click to paste, then Enter. Nothing showing on screen is right.
6. Wait for "The install is finished." If it says "The install did not finish.", read the reason just below, fix it and run it again.

The desktop has three icons: **Bảng điều khiển Linglot** (dashboard), **Cập nhật Linglot** (updates), **Báo lỗi cho Tri** (report a problem).

### First-time setup

The dashboard opens by itself on the **First-time setup** page:

1. **Zalo**: scan the QR code **once** with the Linglot account's Zalo. After that, do not sign this account in to Zalo PC or Zalo Web; Zalo on the phone still works.
2. **Groups**: choose the control group (the management's Zalo group) and, if there is one, the test group; press **Save the groups**. Tick the management and press **Save the management**.
3. **Telegram**: press **Save and send a test**, or **Skip this step**.
4. **Password**: needed only to open the dashboard from another computer.

When the **Status** page says "Zalo: connected", you are done. Vinh only writes drafts so far: the next step is [going live](going-live.md).

![The Zalo page when the bot is signed in](../images/dashboard-zalo.png)

## Updating

The computer updates itself at 03:00: it backs up, tests, switches to the new version, watches for 5 minutes, and goes back by itself if the new version does not run. If a broadcast is running, it waits until the next night.

The buttons on the **Maintenance** page, **Update** section:

- **Update now**: read the notes, press **Yes, update**. The bot stops for a few minutes; press F5 to follow the State line.
- **Go back to the previous version**: when the bot does not work as before after an update. No data is lost, and the computer does not reinstall the version you left by itself. Tell Tri.
- **Pause automatic updates**: for example in an exam week. Start them again with **Turn automatic updates back on**.

![The Maintenance page](../images/dashboard-maintenance.png)

## Moving to another computer

The data, the keys and the Zalo session all move along. Tell Tri first, and have a USB stick ready. A move to a server is Tri's to do.

**On the old computer**

1. **Maintenance** page, open **Move the bot to another computer**. Choose a password of at least 8 characters and write it down: without it the file cannot be opened. Type `MOVE` and press **Move computer**. The old bot stops for good from this moment.
2. Press **Download the move file** and copy `linglot-move-….lglbk` to the USB stick.
3. Press **Switch the bot off for good on this computer**, type `COPIED`, and press the button again.

If the page says "The bot on this computer is still running", stop, do not install the new computer, and message Tri at once.

**On the new computer**

1. [Run the installer](#running-the-installer) and press Enter to skip every key. **Do not scan a QR code.**
2. **Maintenance** page, **Receive the data from the old computer**: choose the file on the USB stick and press **Upload the move file**.
3. Open **Restore from a backup**, choose the uploaded file, type the password and `RESTORE`, and press **Restore**. Do not press again; after about 1 minute press **Open the dashboard again**.
4. Check: Zalo is connected, the keys say "set", the features have their old levels, and Vinh answers in the operations group. If Zalo needs signing in again, scan the QR code once.

After a few good days, delete the `.lglbk` file from the USB stick and the old computer. If the old computer is dead, or restoring fails twice: message Tri.
