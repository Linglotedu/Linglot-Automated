// Zalo Bot: a small test bot on a personal Zalo account, using zca-js (unofficial).
// First run: shows a QR code to scan with the phone signed in to the account.
// Later runs: reuse the saved session in credentials.json (keep that file private).
import { Zalo, ThreadType, LoginQRCallbackEventType } from "zca-js";
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createGateway, createChatMemory, loadConfig } from "./ai.mjs";
import { createReplier } from "./replier.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CREDS = path.join(HERE, "credentials.json");
const QR = path.join(HERE, "qr.png");

// ---- Settings -------------------------------------------------------------
// The bot answers every text message in direct chats with AI.
const ANSWER_GROUPS = false;        // true = also answer every message in groups
const DELAY_MS = [3000, 8000];      // waits this long after the person's last message
const MAX_REPLIES_PER_MINUTE = 5;   // hard cap, to look less like a bot
const MAX_AI_REPLIES_PER_DAY = 100; // caps AI cost if a paid provider is used
// ---------------------------------------------------------------------------

const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

async function imageMetadataGetter(filePath) {
    const data = await fs.promises.readFile(filePath);
    const m = await sharp(data).metadata();
    return { width: m.width, height: m.height, size: m.size || data.length };
}

const zalo = new Zalo({ selfListen: false, logging: false, imageMetadataGetter });

function saveCreds(creds) {
    fs.writeFileSync(CREDS, JSON.stringify(creds, null, 2));
}

async function loginWithQR() {
    log("Starting QR sign-in. A QR image will open: scan it in the Zalo app on the phone.");
    return zalo.loginQR({ qrPath: QR }, async (event) => {
        switch (event.type) {
            case LoginQRCallbackEventType.QRCodeGenerated:
                await event.actions.saveToFile(QR);
                log("QR saved to", QR);
                execFile("cmd.exe", ["/c", "start", "", QR]);
                break;
            case LoginQRCallbackEventType.QRCodeExpired:
                log("QR expired, making a new one.");
                event.actions.retry();
                break;
            case LoginQRCallbackEventType.QRCodeScanned:
                log(`Scanned by ${event.data.display_name}. Confirm on the phone.`);
                break;
            case LoginQRCallbackEventType.QRCodeDeclined:
                log("Sign-in was declined on the phone. Run the bot again to retry.");
                event.actions.abort();
                break;
            case LoginQRCallbackEventType.GotLoginInfo:
                saveCreds(event.data);
                log("Signed in. Session saved to credentials.json.");
                break;
        }
    });
}

async function signIn() {
    if (fs.existsSync(CREDS)) {
        try {
            const api = await zalo.login(JSON.parse(fs.readFileSync(CREDS, "utf8")));
            log("Signed in with the saved session.");
            return api;
        } catch (e) {
            log("Saved session no longer works:", e?.message || e);
        }
    }
    return loginWithQR();
}

const api = await signIn();
try { fs.unlinkSync(QR); } catch {}

// Keep the saved session fresh, so the next start does not need a QR.
const ctx = api.getContext();
const refreshCreds = () =>
    saveCreds({ imei: ctx.imei, userAgent: ctx.userAgent, cookie: api.getCookie().toJSON().cookies });
refreshCreds();
setInterval(refreshCreds, 30 * 60 * 1000);

const me = await api.fetchAccountInfo().catch(() => null);
log("Running as", me?.profile?.displayName ?? api.getOwnId(), "- it answers every direct message. Ctrl+C to stop.");

const aiConfig = loadConfig();
const ai = createGateway({ config: aiConfig, log });
const ready = ai.status().filter((s) => s.state === "ready").map((s) => s.name);
log(ready.length
    ? `AI ready: ${ready.join(" > ")}`
    : "AI off: no key in keys.env. The bot will stay silent until you add one and restart it.");

const replier = createReplier({
    ai,
    memory: createChatMemory(aiConfig.historyTurns),
    log,
    settings: { delayMs: DELAY_MS, maxRepliesPerMinute: MAX_REPLIES_PER_MINUTE, maxAiRepliesPerDay: MAX_AI_REPLIES_PER_DAY },
    send: (text, message) => api.sendMessage({ msg: text }, message.threadId, message.type),
});

api.listener.on("message", (message) => {
    if (message.isSelf) return;
    if (message.type === ThreadType.Group && !ANSWER_GROUPS) return;
    replier.onMessage({ threadId: message.threadId, text: message.data.content, raw: message });
});

api.listener.on("connected", () => log("Listening for messages."));
api.listener.on("error", (e) => log("Listener error:", e?.message || e));
api.listener.on("closed", (code, reason) => {
    if (code === 3000 || code === 3003) {
        log("Stopped: this account was opened in a browser (Zalo Web), which takes over. Close that tab and start the bot again.");
    } else {
        log(`Connection closed (${code}) ${reason || ""}`);
    }
    process.exit(1);
});

api.listener.start({ retryOnClose: true });
