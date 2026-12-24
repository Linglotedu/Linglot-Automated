# Troubleshooting

*Tiếng Việt: [Khi có sự cố](../huong-dan/su-co.md)*

Find what you see on the left and do what it says on the right. Problems show on the **Status** page (yellow ⚠, red ✖) and are sent to Tri on Telegram.

**Report a problem to Tri**: **Maintenance** page, press **Report a problem to Tri**. If the page does not say it was sent by e-mail, press **Download the problem report** and send the file to Tri over Zalo. It holds no messages, keys or passwords.

When the bot runs on a server, Tri looks after the machine, the disk and restarts. Steps marked "Windows PC" are only for a bot on a Windows PC.

## The bot and the dashboard

| You see | Do this |
|---|---|
| The dashboard does not open, or "The bot is starting" | Wait 5 minutes and open it again; the bot restarts by itself. After 10 minutes: message Tri. Windows PC: check that it is on, then restart it **once** |
| "The bot needs checking", "The Linglot bot keeps crashing" | Report a problem to Tri |
| Forgotten dashboard password | Server: ask Tri to set a new one. Windows PC: on that computer press **Forgot the password?** and ask Tri for a one-time code |
| "The update failed; the old version is back" | The bot runs the old version and no data is lost. Message Tri; do not update again |
| "Errors after the recent update" | Message Tri. Windows PC: if the bot does not work as before, [go back to the previous version](windows-pc.md#updating) |
| "No good version is running", "The old bot could not be stopped" | Message Tri **at once** |

## Zalo

| You see | Do this |
|---|---|
| "Zalo: disconnected" | Wait 10 minutes; the bot reconnects by itself. Still red: do as in the next row |
| "Zalo: needs signing in again" | **Zalo** page, press **Sign in again**. If a QR code appears, scan it **once** with the Linglot account's phone. Still not working: press **Scan a new QR code** |
| "The account is in use somewhere else" | Sign the Linglot account out of Zalo PC or Zalo Web elsewhere, then press **Sign in again**. A second time in one day: message Tri |
| "Sending: everything stopped" | Zalo is blocking sending. The bot tries again after 30 minutes. Do not send many messages by hand; message Tri |

Do not press or scan again and again: the bot makes one QR code every 2 minutes, at most 5 an hour, and Zalo may lock an account that scans too often. Waiting messages go out when Zalo is connected again.

## AI

When AI fails, scheduled messages still go out, but Vinh cannot chat, read photos or mark work.

| You see | Do this |
|---|---|
| "AI: no key yet", "The AI key is refused" | **Settings** page, paste the key Tri sends, press **Save key** |
| "The AI account needs a payment", "AI spending is close to its limit" | Message Tri |
| "AI cannot be reached", "AI: refused or failing" | Wait a few hours. After a day: message Tri |

## Backups and data

| You see | Do this |
|---|---|
| "Backup: old" or "none yet" | **Maintenance** page, press **Back up now**. If it fails: message Tri. Windows PC: free the C: drive to more than 2 GB, delete nothing in `C:\Linglot`, and leave the computer on overnight (the bot backs up at 02:30) |
| The job **nightly-backup** is paused | Once a backup works, press **Run again** on that row. For any other paused job, ask Tri first |
| "The database has errors" | Message Tri **at once**; do not restore anything yourself |

## Vinh does not send a message you expect

Check in this order:

1. **Has Vinh started for that class?** If not, messages are only drafts: [going live](going-live.md).
2. **Which level is the feature at?** **Features** page: "off" and "drafts" send nothing; "needs approval" waits up to 24 hours for the management to answer the #A code.
3. **Did somebody stop sending?** **Status** page, press **Let Vinh send again**.
4. **Does Vinh know whose group it is?** **Status** page, "Unclear groups": tell Vinh which student and class the group belongs to.
5. **Was he told to stop writing to that family?** Tell him to start again.
6. **Are quiet hours or test mode set?** There are no quiet hours by default; for test mode, ask Tri to switch it off.
7. **Is the computer's clock wrong?** The bot holds messages to families. Windows PC: Windows Settings, **Time & language**, **Sync now**.

If the bot stops in the middle of sending, it does not send that message again, to avoid sending twice: look in the group, and ask Vinh again if it is not there.

Still unclear: report a problem to Tri and say which message you expected, and when.
