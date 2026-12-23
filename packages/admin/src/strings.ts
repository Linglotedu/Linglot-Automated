import { CHANNEL_REASONS, type ChannelReason, type Mode, type SignInRefusal } from "@linglot/core";
import { VALUE, type T } from "./i18n.js";

/**
 * The one catalogue of the admin page's words, in Vietnamese and English. Pages never write text of their own: they
 * take it from here (a constant, or a function for a sentence with values in it). The type makes a missing language
 * a compile error; `admin-lang.test.ts` renders every page in the three modes and fails on any text outside it.
 * Typed confirmation words accept both languages (THAY DOI or CHANGE, KHOI PHUC or RESTORE, CHUYEN MAY or MOVE).
 */

const t = (vi: string, en: string): T => ({ vi, en });
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export const LAYOUT = {
  title: t("Bảng điều khiển Linglot", "Linglot dashboard"),
  mainMenu: t("Menu chính", "Main menu"),
  language: t("Ngôn ngữ", "Language"),
  /** Each switch position is named in its own words, whatever the page shows. */
  switchVi: t("Tiếng Việt", "Tiếng Việt"),
  switchEn: t("English", "English"),
  switchBoth: t("Song ngữ", "Song ngữ"),
  switchBothHint: t("Tiếng Việt và tiếng Anh", "Vietnamese and English"),
  nav: {
    status: t("Trạng thái", "Status"),
    zalo: t("Zalo", "Zalo"),
    features: t("Tính năng", "Features"),
    books: t("Sách", "Books"),
    notebook: t("Sổ tay", "Notebook"),
    settings: t("Cài đặt", "Settings"),
    maintenance: t("Bảo trì", "Maintenance"),
  },
  noFile: t("Chưa chọn tệp.", "No file chosen."),
  uploading: t("Đang tải lên, đừng đóng trang…", "Uploading, do not close the page…"),
  uploadFailed: t("Tải lên không thành công.", "The upload failed."),
} as const;

export const TIME = {
  none: t("chưa có", "none yet"),
  unknown: t("không rõ", "unknown"),
  daysAgo: (n: number): T => t(`${n} ngày trước`, `${plural(n, "day", "days")} ago`),
  hoursAgo: (n: number): T => t(`${n} giờ trước`, `${plural(n, "hour", "hours")} ago`),
  minutesAgo: (n: number): T => t(`${n} phút trước`, `${plural(n, "minute", "minutes")} ago`),
} as const;

export const COMMON = {
  open: t("Mở", "Open"),
  todo: t("Việc cần làm:", "What to do:"),
  badRequest: t("Yêu cầu không hợp lệ.", "Invalid request."),
  nothingChanged: t("Không có gì thay đổi.", "Nothing changed."),
  noGoBack: t("Không, quay lại", "No, go back"),
  levelWord: { ok: t("Tốt", "Good"), warn: t("Chú ý", "Attention"), bad: t("Lỗi", "Error"), off: t("", "") },
} as const;

/** The plain-text answers of the server (no page around them). */
export const SERVER = {
  badRequest: t("Yêu cầu không hợp lệ.", "Invalid request."),
  badHost: t("Địa chỉ không hợp lệ.", "Invalid address."),
  needToken: t("Cần mã truy cập. Mở Bảng điều khiển bằng biểu tượng trên màn hình nền.", "An access code is needed. Open the dashboard with the icon on the desktop."),
  notSupported: t("Không hỗ trợ.", "Not supported."),
  noCsrf: t("Yêu cầu không hợp lệ (thiếu mã CSRF). Tải lại trang rồi thử lại.", "Invalid request (the CSRF code is missing). Reload the page and try again."),
  moved: t("Bot đã chuyển sang máy khác nên không làm việc này nữa. Tải lại trang.", "The bot has moved to another computer, so it no longer does this. Reload the page."),
  noPage: t("Không có trang này.", "There is no such page."),
  tooLarge: t("Dữ liệu gửi lên quá lớn.", "What was sent is too large."),
  failed: t("Có lỗi trong Bảng điều khiển. Báo Tri.", "Something went wrong in the dashboard. Tell Tri."),
  uploaded: (name: string): T =>
    t(
      `Đã tải tệp chuyển máy lên (${name}). Giờ mở “Khôi phục từ một bản sao lưu” bên dưới, chọn tệp này, nhập mật khẩu chuyển máy và gõ KHOI PHUC.`,
      `The machine-move file is uploaded (${name}). Now open “Restore from a backup” below, choose this file, enter the move password and type RESTORE.`,
    ),
} as const;

export const UPLOAD = {
  tooBig: (mb: number): T => t(`Tệp quá lớn (tối đa ${mb} MB).`, `The file is too large (at most ${mb} MB).`),
  noRoom: (gb: number): T => t(`Ổ đĩa không đủ chỗ: cần còn trống ít nhất ${gb} GB. Dọn bớt ổ đĩa rồi thử lại.`, `Not enough disk space: at least ${gb} GB must be free. Free some space and try again.`),
  notMoveFile: t("Đây không phải tệp chuyển máy của Linglot (tệp .lglbk). Chọn đúng tệp rồi thử lại.", "This is not a Linglot machine-move file (.lglbk). Choose the right file and try again."),
} as const;

// --- Zalo reasons --------------------------------------------------------------------------------------------------

/**
 * The one place that turns a channel's status reason (an English code, kept for the log) into words for people.
 * Every page that shows why Zalo is not connected goes through `channelReason`; nothing shows the raw code.
 */
export const CHANNEL_REASON: Record<ChannelReason, T> = {
  [CHANNEL_REASONS.waitingQr]: t("Bot đang chờ quét mã QR để đăng nhập Zalo.", "The bot is waiting for the QR code to be scanned to sign in to Zalo."),
  [CHANNEL_REASONS.qrFailed]: t("Đăng nhập Zalo bằng mã QR chưa thành công (bị từ chối trên điện thoại hoặc lỗi mạng).", "Signing in to Zalo with the QR code did not work (refused on the phone, or a network error)."),
  [CHANNEL_REASONS.qrExpired]: t("Mã QR đã hết hạn nhiều lần mà chưa ai quét, nên bot ngừng tạo mã mới.", "The QR code expired several times without being scanned, so the bot stopped making new ones."),
  [CHANNEL_REASONS.devProduction]: t("Bản thử nghiệm của Tri không được đăng nhập tài khoản Zalo thật.", "Tri's development copy may not sign in to the real Zalo account."),
  [CHANNEL_REASONS.connecting]: t("Bot đang kết nối với Zalo.", "The bot is connecting to Zalo."),
  [CHANNEL_REASONS.reconnecting]: t("Mất kết nối với Zalo; bot đang tự kết nối lại.", "The connection to Zalo was lost; the bot is reconnecting by itself."),
  [CHANNEL_REASONS.takeover]: t(
    "Tài khoản Zalo của bot đang được dùng ở nơi khác (máy hoặc trình duyệt khác), nên bot đã ngừng kết nối.",
    "The bot's Zalo account is in use somewhere else (another computer or browser), so the bot disconnected.",
  ),
  [CHANNEL_REASONS.needsSignIn]: t(
    "Bot đã tự kết nối lại nhiều lần mà không được. Bấm “Đăng nhập lại”; nếu vẫn không được, bấm “Quét mã QR mới”.",
    "The bot tried to reconnect many times without success. Press “Sign in again”; if that does not work, press “Scan a new QR code”.",
  ),
  [CHANNEL_REASONS.loginStuck]: t("Đăng nhập Zalo bị treo; bot sẽ tự khởi động lại.", "Zalo sign-in is stuck; the bot will restart itself."),
  [CHANNEL_REASONS.offline]: t("Chưa có mạng, bot đang chờ mạng. Bot tự thử lại sau 1, 2, 5 phút, rồi mỗi 20 phút.", "Waiting for the network. The bot tries again after 1, 2 and 5 minutes, then every 20 minutes."),
  [CHANNEL_REASONS.signInWait]: t("Bot vừa đăng nhập nhiều lần nên chờ một lúc rồi mới tạo mã QR mới (để Zalo không chặn).", "The bot signed in several times just now, so it waits a while before making a new QR code (so Zalo does not block it)."),
  [CHANNEL_REASONS.disconnected]: t("Mất kết nối với Zalo.", "The connection to Zalo was lost."),
};
export const CHANNEL_FALLBACK = t("Bot chưa nối được với Zalo.", "The bot is not connected to Zalo yet.");
export const signInWaitUntil = (hhmm: string): T =>
  t(`Bot vừa đăng nhập nhiều lần nên chờ tới ${hhmm} mới tạo mã QR mới (để Zalo không chặn).`, `The bot signed in several times just now, so it waits until ${hhmm} to make a new QR code (so Zalo does not block it).`);

// --- Trạng thái ------------------------------------------------------------------------------------------------------

export const STATUS = {
  heading: t("Trạng thái", "Status"),
  asOf: (when: string): T => t(`Xem lúc ${when}. Tải lại trang để xem mới nhất.`, `As of ${when}. Reload the page to see the latest.`),
  attentionHeading: t("Cần xử lý", "Needs someone"),
  fineHeading: t("Đang chạy tốt", "Working well"),
  openPage: (page: T): T => t(`Mở ${page.vi}`, `Open ${page.en}`),
  allGood: t("Mọi thứ đang chạy tốt.", "Everything is running well."),
  bad: (n: number): T => t(`Có ${n} việc cần xử lý.`, `${plural(n, "thing needs", "things need")} dealing with.`),
  warn: (n: number): T => t(`Mọi thứ chạy, có ${n} điều cần chú ý.`, `Everything runs; ${plural(n, "thing needs", "things need")} attention.`),
  toConfirm: t("Nhóm chưa rõ", "Unclear groups"),
  toConfirmCount: (n: number): T => t(`Nhóm chưa rõ (${n})`, `Unclear groups (${n})`),
  noneToConfirm: t("Vinh nhận ra hết các nhóm.", "Vinh recognised every group."),
  toConfirmIntro: t(
    "Các nhóm có tên rõ thì Vinh tự nhận. Còn những nhóm này Vinh chưa chắc nên chưa nhắn gì vào đó; Vinh hỏi gộp trong một tin ở nhóm điều hành, nhiều nhất mỗi tuần một lần.",
    "Vinh recognises groups with a plain name by himself. He is not sure about these, so he writes nothing there; he asks about them in one message in the control group, at most once a week.",
  ),
  colGroup: t("Nhóm", "Group"),
  colGuess: t("Bot đoán là", "The bot's guess"),
  kind: {
    main: t("nhóm lớp chính", "main class group"),
    private: t("nhóm riêng của học viên", "a student's private group"),
    control: t("nhóm điều khiển", "control group"),
    staff: t("nhóm nhân viên cả trung tâm (chỉ đọc)", "centre-wide staff group (read only)"),
    teachers: t("nhóm giáo viên của lớp", "a class's teacher group"),
    one_to_one: t("tin nhắn riêng", "one-to-one chat"),
    test: t("nhóm thử nghiệm", "test group"),
    unknown: t("chưa rõ loại", "kind not known"),
  } as Record<string, T>,
  ofClass: (c: string): T => t(`, lớp ${c}`, `, class ${c}`),
  ofStudent: (s: string): T => t(`, học viên ${s}`, `, student ${s}`),
} as const;

export const LIGHTS = {
  botFailed: t("Bot cần được xem", "The bot needs checking"),
  botFailedDetail: t("Bot không hoạt động bình thường.", "The bot is not working normally."),
  botFailedFix: t("Chụp màn hình trang này gửi Tri, hoặc bấm “Báo lỗi cho Tri” ở mục Bảo trì.", "Send Tri a screenshot of this page, or press “Report a problem to Tri” under Maintenance."),
  botStarting: t("Bot đang khởi động", "The bot is starting"),
  botStartingDetail: t("Chờ vài phút rồi tải lại trang.", "Wait a few minutes, then reload the page."),
  botStartingFix: t("Nếu quá 10 phút vẫn thế, báo Tri.", "If it is still like this after 10 minutes, tell Tri."),
  botStopping: t("Bot đang dừng", "The bot is stopping"),
  botStoppingDetail: t("Bot đang tắt.", "The bot is shutting down."),
  botStoppingFix: t("Bình thường nó sẽ tự chạy lại; nếu không, báo Tri.", "Normally it starts again by itself; if not, tell Tri."),
  zaloOk: t("Zalo: đã kết nối", "Zalo: connected"),
  zaloAccount: (name: string): T => t(`Tài khoản ${name}.`, `Account ${name}.`),
  zaloSignedIn: t("Đã đăng nhập.", "Signed in."),
  zaloNeedsQr: t("Zalo: cần đăng nhập lại", "Zalo: needs signing in again"),
  zaloNeedsQrDetail: t("Bot đã bị đăng xuất khỏi Zalo nên chưa đọc hay gửi được tin.", "The bot was signed out of Zalo, so it cannot read or send messages."),
  zaloNeedsQrFix: t("Mở mục Zalo và quét mã QR bằng điện thoại.", "Open Zalo in the menu and scan the QR code with the phone."),
  zaloDown: t("Zalo: mất kết nối", "Zalo: disconnected"),
  zaloDownFix: t(
    "Nếu vừa mất kết nối, chờ vài phút, bot tự thử lại. Nếu bot đã ngừng tự kết nối lại hoặc vẫn đỏ sau 10 phút, mở mục Zalo và bấm “Đăng nhập lại”.",
    "If it just disconnected, wait a few minutes: the bot tries again by itself. If the bot has stopped trying to reconnect, or this is still red after 10 minutes, open Zalo in the menu and press “Sign in again”.",
  ),
  aiOk: t("AI: đã có khoá", "AI: key present"),
  aiOkDetail: t("Bot có khoá để dùng AI.", "The bot has a key to use AI."),
  aiFailing: t("AI: đang bị từ chối hoặc lỗi", "AI: refused or failing"),
  aiFailingDetail: (error: string): T => t(`Vinh chưa trả lời được: lần gọi AI gần nhất không thành công (${error}).`, `Vinh cannot answer: the latest AI call failed (${error}).`),
  aiFailingFix: t("HTTP 402: kiểm tra phần thanh toán của tài khoản AI. HTTP 401 hoặc 403: nhập lại khoá AI trong mục Cài đặt. Lỗi khác: chờ vài phút.", "HTTP 402: check the billing of the AI account. HTTP 401 or 403: enter the AI key again under Settings. Anything else: wait a few minutes."),
  aiMissing: t("AI: chưa có khoá", "AI: no key yet"),
  aiMissingDetail: t("Các việc cần AI sẽ phải chờ.", "Work that needs AI will have to wait."),
  aiMissingFix: t("Nhập khoá AI trong mục Cài đặt.", "Enter an AI key under Settings."),
  googleOk: t("Google: mở được file lớp", "Google: class files can be opened"),
  googleShare: (email: string): T => t(`Chia sẻ file lớp cho ${email}, quyền Người chỉnh sửa.`, `Share a class file with ${email}, as Editor.`),
  googleMissing: t("Google: chưa có khoá", "Google: no key yet"),
  googleUnreadable: t("Google: khoá không đọc được", "Google: the key cannot be read"),
  googleMissingDetail: t("Vinh chưa mở được file Google Sheets của lớp nào: chưa có danh sách lớp, kế hoạch tuần và bảng điểm.", "Vinh cannot open any class's Google Sheets file: no class lists, weekly plans or marks yet."),
  googleMissingFix: t("Dán cả tệp khoá tài khoản dịch vụ Google vào ô “Tài khoản dịch vụ Google (JSON)” trong mục Cài đặt.", "Paste the whole key file of the Google service account into “Google service account (JSON)” under Settings."),
  googleFailing: t("Google: khoá chưa dùng được", "Google: the key does not work"),
  googleFailingDetail: (email: string, why: string): T => t(`Tài khoản ${email}: ${why}.`, `Account ${email}: ${why}.`),
  googleFailingFix: t("Kiểm tra mạng; nếu mạng vẫn chạy thì tạo khoá mới cho tài khoản dịch vụ rồi dán lại trong mục Cài đặt.", "Check the network; if it works, make a new key for the service account and paste it again under Settings."),
  queueHeld: t("Hàng đợi: đang giữ tin gửi cho phụ huynh/học viên", "Queue: holding messages to parents and students"),
  sendHeld: t("Gửi tin: đã ngừng hết", "Sending: everything stopped"),
  sendHeldFix: t(
    "Đừng gửi tay hàng loạt từ tài khoản Linglot; báo Tri. Bot tự thử gửi một tin vào nhóm điều khiển sau 30 phút rồi thưa dần, và gửi lại như thường nếu được. Muốn gửi lại ngay: gõ “tiếp tục gửi” trong nhóm điều khiển rồi duyệt mã #A hiện trên trang này.",
    "Do not send to many groups by hand from the Linglot account; tell Tri. The bot tries one message to the control group after 30 minutes, then less often, and sends as usual again once it goes through. To send again at once: type “resume sending” in the control group, then approve the #A code shown on this page.",
  ),
  queueHeldFix: t("Kiểm tra đồng hồ máy tính (ngày giờ) rồi báo Tri nếu vẫn bị giữ.", "Check the computer's clock (date and time), then tell Tri if they are still held."),
  queue: (n: number): T => t(`Hàng đợi: ${n} tin chờ gửi`, `Queue: ${plural(n, "message", "messages")} waiting`),
  drafts: (n: number): T => t(`${n} bản nháp chờ xem.`, `${plural(n, "draft", "drafts")} to look at.`),
  lastSend: t("Tin gửi gần nhất", "Last message sent"),
  lastSendNone: t("Chưa gửi tin nào.", "Nothing sent yet."),
  backupNone: t("Sao lưu: chưa có bản nào", "Backup: none yet"),
  backupNoneDetail: t("Chưa có bản sao lưu nào trên máy này.", "There is no backup on this computer yet."),
  backupNoneFix: t("Bấm “Sao lưu ngay” ở mục Bảo trì.", "Press “Back up now” under Maintenance."),
  backupOld: t("Sao lưu: đã cũ", "Backup: old"),
  backupOldDetail: (when: string, ago: string): T => t(`Bản gần nhất là ${when} (${ago}).`, `The latest is from ${when} (${ago}).`),
  backupOldFix: t("Bấm “Sao lưu ngay” ở mục Bảo trì và báo Tri nếu bản tự động không chạy.", "Press “Back up now” under Maintenance, and tell Tri if the automatic backup does not run."),
  alertsMissing: t("Báo động Telegram: chưa cài", "Telegram alerts: not set up"),
  alertsMissingDetail: t("Thiếu mã bot hoặc mã cuộc trò chuyện Telegram, nên khi bot ngừng sẽ không ai được báo.", "The Telegram bot token or chat ID is missing, so nobody is told when the bot stops."),
  alertsMissingFix: t("Nhập hai khoá Telegram trong mục Cài đặt, rồi bấm “Gửi thử báo động”.", "Enter both Telegram keys under Settings, then press “Send a test alert”."),
  alertsFailing: t("Báo động Telegram: không gửi được", "Telegram alerts: not getting through"),
  alertsFailingDetail: (when: string, why: string): T => t(`Lần gửi gần nhất (${when}) bị lỗi: ${why}. Báo động không tới được Tri.`, `The last send (${when}) failed: ${why}. Alerts are not reaching Tri.`),
  alertsFailingFix: t("Kiểm tra mạng; nếu mạng vẫn chạy, nhập lại hai khoá Telegram trong mục Cài đặt rồi bấm “Gửi thử báo động”.", "Check the network; if it works, enter both Telegram keys again under Settings, then press “Send a test alert”."),
  alertsOk: t("Báo động Telegram: đang chạy", "Telegram alerts: working"),
  alertsOkDetail: (when: string): T => t(`Gửi được lần cuối ${when}.`, `Last got through ${when}.`),
  alertsUntested: t("Báo động Telegram: chưa gửi lần nào", "Telegram alerts: nothing sent yet"),
  alertsUntestedDetail: t("Đã có khoá nhưng bot chưa gửi báo động nào, nên chưa biết khoá có đúng không.", "The keys are there, but the bot has not sent an alert yet, so it is not known whether they are right."),
  alertsUntestedFix: t("Bấm “Gửi thử báo động” trong mục Cài đặt.", "Press “Send a test alert” under Settings."),
  backupOk: t("Sao lưu: gần đây", "Backup: recent"),
  backupOkDetail: (when: string): T => t(`Bản gần nhất ${when}.`, `The latest is from ${when}.`),
  version: (v: string): T => t(`Phiên bản ${v}`, `Version ${v}`),
  dryRun: t("Đang chạy thử: không gửi gì lên Zalo.", "Dry run: nothing is sent to Zalo."),
  live: t("Chạy thật.", "Running for real."),
} as const;

// --- Tính năng -------------------------------------------------------------------------------------------------------

export const MODE: Record<Mode, T> = { off: t("tắt", "off"), shadow: t("nháp", "drafts"), confirm: t("cần duyệt", "needs approval"), auto: t("tự động", "automatic") };
export const MODE_HELP: Record<Mode, T> = {
  off: t("Không làm gì cả.", "Does nothing."),
  shadow: t("Chỉ soạn nháp để mình xem, không gửi gì lên Zalo.", "Only writes drafts for us to look at; sends nothing to Zalo."),
  confirm: t("Soạn xong, hỏi ban quản lý duyệt rồi mới gửi.", "Writes the message, then asks the management to approve before sending."),
  auto: t("Tự làm và tự gửi, không hỏi lại.", "Does the work and sends by itself, without asking."),
};

export const FEATURES = {
  heading: t("Tính năng", "Features"),
  intro: t(
    "Mỗi tính năng có bốn mức: tắt (không làm gì), nháp (chỉ soạn nháp, không gửi), cần duyệt (hỏi ban quản lý trước khi gửi) và tự động (tự gửi). Tính năng chỉ gửi cho ban quản lý (nhóm điều hành, nhóm thử nghiệm, tin nhắn cho ban quản lý, báo động) bắt đầu ở mức tự động; tính năng gửi cho phụ huynh, học viên hay nhân viên bắt đầu ở mức nháp, và nút “Bắt đầu” ở trên bật tất cả cùng một lúc.",
    "Each feature has four levels: off (does nothing), drafts (only writes drafts, sends nothing), needs approval (asks the management before sending) and automatic (sends by itself). Features that only write to the management (the control group, the test group, messages to the management, alerts) start at automatic; features that write to families or staff start at drafts, and the “Start” button above switches them all on at once.",
  ),
  start: {
    heading: t("Cho Vinh bắt đầu", "Start Vinh"),
    notYet: t("Vinh mới chỉ soạn nháp, chưa tự nhắn cho lớp, thầy cô hay gia đình nào.", "Vinh only writes drafts; he sends nothing by himself to classes, teachers or families yet."),
    partly: (list: T): T => t(`Vinh đang chạy, nhưng các việc này vẫn mới soạn nháp: ${list.vi}.`, `Vinh is running, but these still only draft: ${list.en}.`),
    running: (classes: string): T => (classes === "" ? t("Vinh đang chạy thật cho mọi lớp.", "Vinh is running for every class.") : t(`Vinh đang chạy thật cho lớp ${classes}; các lớp khác mới soạn nháp.`, `Vinh is running for ${classes}; for the other classes he only drafts.`)),
    classesLabel: t("Chỉ các lớp này (ví dụ B1.9, B2.2); để trống là mọi lớp", "Only these classes (e.g. B1.9, B2.2); empty means every class"),
    button: t("Bắt đầu", "Start"),
    confirmTitle: t("Xác nhận cho Vinh bắt đầu", "Confirm starting Vinh"),
    who: (classes: string): T => (classes === "" ? t("Cho mọi lớp.", "For every class.") : t(`Chỉ cho lớp ${classes}.`, `Only for ${classes}.`)),
    what: (list: T): T => t(`Các việc chạy thật: ${list.vi}.`, `What starts for real: ${list.en}.`),
    reach: (main: number, teachers: number, families: number): T => t(`Vinh sẽ tự nhắn trong ${main} nhóm chính, ${teachers} nhóm giáo viên và ${families} nhóm riêng.`, `Vinh will write by himself in ${plural(main, "main group", "main groups")}, ${plural(teachers, "teacher group", "teacher groups")} and ${plural(families, "private group", "private groups")}.`),
    leftOff: (list: T): T => t(`Đang tắt nên để yên: ${list.vi}.`, `Switched off, so left alone: ${list.en}.`),
    yes: t("Đồng ý, bắt đầu", "Yes, start"),
    done: t("Vinh đã bắt đầu làm thật.", "Vinh has started for real."),
    pause: t("Tạm nghỉ, quay về soạn nháp", "Pause, back to drafts"),
    paused: (n: number): T => t(`Vinh quay về soạn nháp${n > 0 ? `, bỏ ${n} tin đang chờ gửi` : ""}.`, `Vinh is back to drafting${n > 0 ? `; ${plural(n, "waiting message", "waiting messages")} dropped` : ""}.`),
    badClass: (typed: string): T => t(`Mã lớp chưa đúng: ${typed}. Viết như B1.9 hoặc IE8, cách nhau bằng dấu phẩy.`, `Not a class code: ${typed}. Write them like B1.9 or IE8, separated by commas.`),
  },
  known: {
    "group-registry": { title: t("Sổ nhóm Zalo", "Group registry"), description: t("Nhận biết các nhóm Zalo (lớp, phụ huynh, nội bộ) và hỏi gộp khi chưa chắc.", "Recognises the Zalo groups (classes, parents, internal) and asks about the unclear ones in one message.") },
    "control-room": { title: t("Phòng điều khiển", "Control room"), description: t("Nhận lệnh trong nhóm điều khiển, ví dụ gửi thông báo tới các nhóm sau khi được duyệt.", "Takes commands in the control group, for example sending an announcement to groups once approved.") },
    "core-maintenance": { title: t("Bảo trì tự động", "Automatic maintenance"), description: t("Dọn dữ liệu cũ, sao lưu hằng đêm, kiểm tra đồng hồ máy và khoá bí mật.", "Clears old data, backs up every night, checks the computer's clock and the secret keys.") },
  } as Record<string, { title: T; description: T }>,
  current: (mode: T, help: T): T => t(`Mức hiện tại: *${mode.vi}* — ${help.vi}`, `Current level: *${mode.en}* — ${help.en}`),
  inUse: (mode: T): T => t(`${mode.vi} (đang dùng)`, `${mode.en} (in use)`),
  maxNote: (mode: T): T => t(`Tính năng này không được vượt quá mức “${mode.vi}”.`, `This feature may not go above “${mode.en}”.`),
  noDrafts: t("Chưa có bản nháp nào.", "No drafts yet."),
  draftsSummary: (all: number, shown: number): T => t(`${all} bản nháp (hiện ${shown} mới nhất)`, `${plural(all, "draft", "drafts")} (the ${shown} newest shown)`),
  colAt: t("Lúc", "When"),
  colGroup: t("Nhóm", "Group"),
  colDraft: t("Nội dung nháp", "Draft text"),
  mediaOnly: t("(chỉ có ảnh hoặc tệp)", "(photos or files only)"),
  reactionDraft: (emoji: string): T => t(`(thả cảm xúc ${emoji})`, `(reaction ${emoji})`),
  confirmAutoTitle: t("Xác nhận chuyển sang tự động", "Confirm switching to automatic"),
  confirmAutoHeading: (title: T): T => t(`Chuyển “${title.vi}” sang tự động?`, `Switch “${title.en}” to automatic?`),
  confirmAutoWarn: t("Ở mức tự động, bot tự gửi tin lên Zalo mà không hỏi lại.", "At the automatic level the bot sends messages to Zalo without asking again."),
  confirmAutoWarnDetail: t("Chỉ làm khi các bản nháp đã đúng nhiều ngày liền.", "Only do this once the drafts have been right for many days in a row."),
  confirmAutoYes: t("Đồng ý, chuyển sang tự động", "Yes, switch to automatic"),
  changed: (title: T, mode: T): T => t(`Đã chuyển “${title.vi}” sang mức ${mode.vi}.`, `“${title.en}” is now set to “${mode.en}”.`),
  refused: t("Không đổi được: mức này không được phép cho tính năng đó.", "Not changed: this level is not allowed for that feature."),
  failed: t("Không đổi được mức này, thử lại hoặc báo Tri.", "The level could not be changed; try again or tell Tri."),
  auditReason: t("Đổi từ Bảng điều khiển", "Changed from the dashboard"),
} as const;

// --- Zalo ------------------------------------------------------------------------------------------------------------

export const ZALO = {
  heading: t("Đăng nhập Zalo", "Zalo sign-in"),
  refusal: {
    connected: t("Zalo đang kết nối, không cần đăng nhập lại.", "Zalo is connected; no need to sign in again."),
    "not-started": t("Bot chưa khởi động xong; thử lại sau vài phút.", "The bot has not finished starting; try again in a few minutes."),
    reconnecting: t("Bot đang tự kết nối lại, cô chờ vài phút.", "The bot is reconnecting by itself; please wait a few minutes."),
    "qr-live": t("Mã QR đang hiện ở trang Zalo, cô quét mã đó.", "A QR code is showing on the Zalo page; please scan that one."),
    "too-soon": t("Bot vừa thử đăng nhập bằng phiên đã lưu; chờ khoảng 2 phút rồi bấm lại.", "The bot just tried the saved session; wait about 2 minutes, then press again."),
    "signing-in": t("Bot đang đăng nhập, cô chờ một chút.", "Signing in, please wait."),
  } satisfies Record<SignInRefusal, T>,
  scanQr: t("Quét mã QR mới", "Scan a new QR code"),
  scanQrNote: t("Chỉ dùng khi “Đăng nhập lại” không được: bot tạo mã QR mới ngay (tính vào giới hạn mã QR).", "Only when “Sign in again” does not work: the bot makes a new QR code at once (it counts towards the QR limit)."),
  signInAgain: t("Đăng nhập lại", "Sign in again"),
  signInWaitNote: (hhmm: string): T =>
    t(`Bot thử phiên đăng nhập đã lưu trước. Nếu cần mã QR mới, bot vừa tạo mã gần đây nên phải chờ tới ${hhmm}.`, `The bot tries the saved session first. If a new QR code is needed, it made one recently and must wait until ${hhmm}.`),
  signInNote: (perHour: number, left: number): T =>
    t(
      `Bot thử phiên đăng nhập đã lưu trước; nếu không được thì tạo một mã QR mới. Mã QR tối đa 1 lần mỗi 2 phút và ${perHour} lần mỗi giờ (còn ${left} lần trong giờ này), để Zalo không chặn.`,
      `The bot tries the saved session first; if that fails it makes a new QR code. At most 1 QR code every 2 minutes and ${perHour} an hour (${left} left this hour), so Zalo does not block it.`,
    ),
  connected: t("Đã đăng nhập", "Signed in"),
  connectedDetail: (account: string | undefined): T =>
    account ? t(`Tài khoản ${account}. Không cần quét mã QR.`, `Account ${account}. No QR code needed.`) : t("Không cần quét mã QR.", "No QR code needed."),
  waitTitle: t("Chờ trước khi tạo mã QR mới", "Waiting before making a new QR code"),
  waitDetail: t("Trang tự tải lại; khi tới giờ, mã QR hiện ở đây.", "The page reloads by itself; when the time comes, the QR code appears here."),
  lostTitle: t("Mất kết nối Zalo", "Zalo disconnected"),
  lostFix: t(
    "Nếu bot đang tự kết nối lại, chờ vài phút. Nếu bot đã ngừng tự kết nối lại, bấm “Đăng nhập lại” rồi quét mã QR. Nếu vẫn lỗi, bấm “Báo lỗi cho Tri” ở mục Bảo trì.",
    "If the bot is reconnecting by itself, wait a few minutes. If it has stopped trying to reconnect, press “Sign in again”, then scan the QR code. If it still fails, press “Report a problem to Tri” under Maintenance.",
  ),
  step1: t("Mở Zalo trên điện thoại của tài khoản Linglot.", "Open Zalo on the Linglot account's phone."),
  step2: t("Chọn biểu tượng quét mã QR (trong ô tìm kiếm hoặc mục Cá nhân).", "Choose the QR scan icon (in the search box or under Personal)."),
  step3: t("Quét mã bên dưới và bấm xác nhận đăng nhập trên điện thoại.", "Scan the code below and confirm the sign-in on the phone."),
  needsTitle: t("Cần đăng nhập", "Sign-in needed"),
  waitingQr: t("Đang chờ mã QR từ Zalo. Trang tự tải lại sau vài giây.", "Waiting for the QR code from Zalo. The page reloads in a few seconds."),
  scanTitle: t("Cần quét mã QR", "Scan the QR code"),
  qrAlt: t("Mã QR đăng nhập Zalo", "Zalo sign-in QR code"),
  qrMade: (when: string, ago: string): T =>
    t(
      `Mã tạo lúc ${when} (${ago}). Trang tự tải lại mỗi 5 giây; mã hết hạn sẽ được đổi mã mới. Nếu mã không đổi nữa, bấm “Đăng nhập lại”.`,
      `Code made at ${when} (${ago}). The page reloads every 5 seconds; an expired code is replaced. If the code stops changing, press “Sign in again”.`,
    ),
  cannotSignIn: t("Kênh Zalo này không đăng nhập lại được từ trang này. Khởi động lại máy tính một lần.", "This Zalo channel cannot sign in again from this page. Restart the computer once."),
  flashConnected: t("Đã kết nối.", "Connected."),
  flashConnecting: t("Đang kết nối bằng phiên đã lưu…", "Connecting with the saved session…"),
  flashOffline: t("Chưa có mạng, bot sẽ tự thử lại.", "No network yet; the bot will try again by itself."),
  flashSignInWait: t(
    "Phiên đã lưu không dùng được, và bot vừa tạo mã QR gần đây nên phải chờ; trang ghi giờ sẽ tạo mã mới.",
    "The saved session cannot be used, and the bot made a QR code recently so it must wait; the page shows when it will make a new one.",
  ),
  flashStarted: t(
    "Đã bắt đầu đăng nhập lại. Nếu cần quét, mã QR mới hiện ở đây sau vài giây; quét bằng Zalo trên điện thoại.",
    "Signing in again has started. If scanning is needed, a new QR code appears here in a few seconds; scan it with Zalo on the phone.",
  ),
  flashFailed: t("Không bắt đầu đăng nhập lại được. Thử lại sau vài phút hoặc báo Tri.", "Signing in again could not start. Try again in a few minutes or tell Tri."),
  cannotQr: t("Kênh Zalo này không tạo mã QR mới từ trang này được.", "This Zalo channel cannot make a new QR code from this page."),
  qrWait: t("Bot vừa tạo mã QR gần đây nên phải chờ; trang ghi giờ sẽ tạo mã mới.", "The bot made a QR code recently, so it must wait; the page shows when it will make a new one."),
  qrMaking: t("Đang tạo mã QR mới. Mã hiện ở đây sau vài giây; quét bằng Zalo trên điện thoại.", "Making a new QR code. It appears here in a few seconds; scan it with Zalo on the phone."),
  qrFailed: t("Không tạo được mã QR mới. Thử lại sau vài phút hoặc báo Tri.", "A new QR code could not be made. Try again in a few minutes or tell Tri."),
} as const;

// --- Cài đặt ---------------------------------------------------------------------------------------------------------

export const SECRET_LABEL: Record<string, T> = {
  AI_GEMINI_KEY: t("Khoá AI Gemini", "Gemini AI key"),
  AI_GROQ_KEY: t("Khoá AI Groq", "Groq AI key"),
  AI_OPENROUTER_KEY: t("Khoá AI OpenRouter", "OpenRouter AI key"),
  AI_DEEPSEEK_KEY: t("Khoá AI DeepSeek", "DeepSeek AI key"),
  AI_CLAUDE_KEY: t("Khoá AI Claude", "Claude AI key"),
  TELEGRAM_BOT_TOKEN: t("Telegram: mã bot (nhận báo động)", "Telegram: bot token (receives alerts)"),
  TELEGRAM_CHAT_ID: t("Telegram: mã cuộc trò chuyện nhận báo động", "Telegram: ID of the chat that receives alerts"),
  SMTP_URL: t("E-mail báo động (địa chỉ SMTP)", "Alert e-mail (SMTP address)"),
  GOOGLE_SA_JSON: t("Tài khoản dịch vụ Google (JSON)", "Google service account (JSON)"),
  GITHUB_READ_TOKEN: t("Token GitHub chỉ đọc (không bắt buộc, chỉ khi repo riêng tư)", "Read-only GitHub token (optional, only for a private repository)"),
  BACKUP_PASSPHRASE: t("Mật khẩu cho bản sao lưu ngoài máy", "Password for off-site backups"),
  HEALTHCHECK_URL: t("Đường dẫn kiểm tra từ xa (healthchecks.io)", "Remote check URL (healthchecks.io)"),
  STAFF_RELAY_KEY: t("Khoá nhận tin điểm danh từ công cụ Zoom", "Key for attendance messages from the Zoom tool"),
};

/** Scopes of the core, named for people; a feature's scope takes the feature's title. */
export const SCOPE: Record<string, T> = {
  outbox: t("Hàng đợi gửi tin", "Sending queue"),
  pipeline: t("Xử lý tin nhắn đến", "Incoming messages"),
  archive: t("Lưu trữ tin nhắn", "Message archive"),
  commands: t("Lệnh và duyệt", "Commands and approvals"),
  alerts: t("Cảnh báo", "Alerts"),
  ai: t("AI", "AI"),
  updates: t("Tự cập nhật", "Automatic update"),
  language: t("Ngôn ngữ", "Language"),
  conversation: t("Trò chuyện với Vinh", "Talking with Vinh"),
  persona: t("Tên và cách xưng hô", "Name and forms of address"),
  qa: t("Trả lời phụ huynh", "Answers to families"),
};

export const SETTINGS = {
  partsLabel: t("Các phần của trang Cài đặt", "Parts of the Settings page"),
  partKeys: t("Khoá", "Keys"),
  partGroups: t("Nhóm và người", "Groups and people"),
  advancedHeading: t("Nâng cao", "Advanced"),
  advancedIntro: t(
    "Phần này ít khi cần đổi và đã có sẵn giá trị đúng. Hỏi Tri trước khi đổi bất cứ điều gì ở đây.",
    "These rarely need changing and already have the right values. Ask Tri before changing anything here.",
  ),
  keysHeading: t("Khoá và mật khẩu", "Keys and passwords"),
  otherKeys: t("Khoá khác (không bắt buộc)", "Other keys (optional)"),
  otherKeysBad: t("có khoá không đọc được", "a key is unreadable"),
  otherKeysIntro: t(
    "Chỉ cần khi Tri bảo: khoá AI dự phòng, e-mail báo động, tài khoản Google, GitHub, mật khẩu sao lưu ngoài máy, khoá điểm danh Zoom.",
    "Only needed when Tri says so: spare AI keys, alert e-mail, the Google account, GitHub, the off-site backup password, the Zoom attendance key.",
  ),
  overridesCount: (n: number): T => t(`Cài đặt đã chỉnh riêng (${n})`, `Settings changed on this computer (${n})`),
  unknownName: t("chưa biết tên", "name not known"),
  keysIntro: t("Chỉ ghi, không xem lại được: ô nhập luôn để trống, trang này không bao giờ hiện giá trị đã lưu.", "Write-only: the boxes are always empty, and this page never shows a saved value."),
  secretNone: t("chưa có", "not set"),
  secretBad: t("không đọc được — hãy nhập lại", "unreadable — please enter it again"),
  secretSet: t("đã có", "set"),
  secretSetAt: (when: string, expires: string | undefined): T =>
    t(`đặt lúc ${when}${expires ? `, hết hạn ${expires}` : ""}`, `set at ${when}${expires ? `, expires ${expires}` : ""}`),
  newValue: t("Giá trị mới", "New value"),
  expiresAt: t("Ngày hết hạn", "Expiry date"),
  replaceKey: t("Thay khoá", "Replace key"),
  saveKey: t("Lưu khoá", "Save key"),
  relayMake: t("Tạo khoá", "Make a key"),
  relayRemake: t("Tạo khoá mới (khoá cũ hết dùng)", "Make a new key (the old one stops working)"),
  relayMadeHeading: t("Khoá cho công cụ Zoom", "The Zoom tool's key"),
  relayMadeIntro: t("Chép hai giá trị này vào công cụ Zoom: Apps Script, Project Settings, Script properties. Khoá chỉ hiện một lần này.", "Copy these two values into the Zoom tool: Apps Script, Project Settings, Script properties. The key is shown only this once."),
  relayAddress: t("Địa chỉ Bảng điều khiển này (ví dụ https://app.linglot.vn), rồi thêm", "This dashboard's address (for example https://app.linglot.vn), followed by"),
  relayMadeNote: t("Đừng tải lại trang này: tải lại sẽ tạo khoá khác.", "Do not reload this page: that would make another key."),
  relayBack: t("Đã chép xong, về Cài đặt", "Copied, back to Settings"),
  privateRepo: t("Repo riêng tư (không bắt buộc)", "Private repository (optional)"),
  privateRepoNote: t("Chỉ cần khi Tri chuyển kho mã nguồn sang riêng tư. Kho hiện là công khai: để trống.", "Only needed if Tri makes the code repository private. It is public now: leave this empty."),
  overridesHeading: t("Cài đặt đã chỉnh riêng", "Settings changed on this computer"),
  newDefault: (name: T, cls: string | undefined, def: string, override: string): T =>
    t(
      `${name.vi}${cls ? ` (lớp ${cls})` : ""}: mặc định mới là ${def} nhưng máy này đang dùng ${override}. Bấm “Đặt lại” nếu muốn dùng mặc định mới.`,
      `${name.en}${cls ? ` (class ${cls})` : ""}: the new default is ${def} but this computer uses ${override}. Press “Reset” to use the new default.`,
    ),
  noOverrides: t("Chưa chỉnh gì riêng: mọi cài đặt đang theo mặc định.", "Nothing changed here: every setting follows its default."),
  colSetting: t("Cài đặt", "Setting"),
  colValue: t("Giá trị", "Value"),
  colWho: t("Ai đổi, lúc nào", "Who changed it, when"),
  colDefault: t("Mặc định", "Default"),
  colAt: t("Lúc", "When"),
  colChange: t("Trước → sau", "Before → after"),
  colBy: t("Ai đổi", "Changed by"),
  ofClass: (name: T, cls: string): T => t(`${name.vi} (lớp ${cls})`, `${name.en} (class ${cls})`),
  triOnly: t("Mục này Tri đổi.", "Tri changes this one."),
  confirmWord: t("Gõ chữ THAY DOI (hoặc CHANGE) để xác nhận", "Type CHANGE (or THAY DOI) to confirm"),
  confirmLimitNote: t("Đây là giới hạn giữ cho tài khoản Zalo an toàn: chỉ đổi khi Tri đồng ý.", "This is a limit that keeps the Zalo account safe: change it only when Tri agrees."),
  reset: t("Đặt lại", "Reset"),
  save: t("Lưu", "Save"),
  readonly: t("Chỉ xem: nhờ Tri đổi.", "View only: ask Tri to change it."),
  overridden: t("(đã chỉnh riêng)", "(changed here)"),
  on: t("bật", "on"),
  off: t("tắt", "off"),
  notSet: t("(chưa đặt)", "(not set)"),
  defaultValue: t("mặc định", "default"),
  byDashboard: t("Bảng điều khiển", "Dashboard"),
  editorHeading: t("Sửa cài đặt", "Change settings"),
  editorIntro: t(
    "Sửa một giá trị rồi bấm “Lưu” ở dòng đó. Bot kiểm tra giá trị trước khi lưu; giá trị sai không được lưu. Dòng ghi “Chỉ xem” thì nhờ Tri đổi. Nếu không chắc, hỏi Tri trước khi đổi.",
    "Change a value, then press “Save” on that line. The bot checks the value before saving; a wrong value is not saved. Lines marked “View only” are for Tri. If unsure, ask Tri first.",
  ),
  history: t("Lịch sử thay đổi cài đặt", "History of setting changes"),
  badNumber: (v: string): T => t(`Giá trị “${v}” không hợp lệ: cần một con số.`, `The value “${v}” is not valid: a number is needed.`),
  badBoolean: t("Giá trị không hợp lệ: chọn bật hoặc tắt.", "Not a valid value: choose on or off."),
  badEnum: t("Giá trị không hợp lệ: chọn một mục trong danh sách.", "Not a valid value: choose an item from the list."),
  badJson: t("Giá trị không hợp lệ: JSON viết sai (thiếu dấu ngoặc hoặc dấu phẩy?).", "Not a valid value: the JSON is malformed (a missing bracket or comma?)."),
  tooLong: (max: number): T => t(`Giá trị không hợp lệ: dài quá ${max} ký tự.`, `Not a valid value: longer than ${max} characters.`),
  peopleHeading: t("Người và vai trò", "People and roles"),
  admins: t("Quản trị viên (đặt trong tệp cấu hình máy, chỉ xem)", "Administrators (set in the machine's configuration file, view only)"),
  noneYet: t("Chưa có.", "None yet."),
  noControl: t("Chưa chọn nhóm điều khiển, nên chưa có danh sách người. Chọn nhóm điều khiển ở phần ngay trên trước.", "No control group is chosen, so there is no list of people yet. Choose the control group just above first."),
  peopleIntro: t(
    "Đây là các thành viên của nhóm điều khiển. Đánh dấu những người là ban quản lý: họ được duyệt tin và bật chế độ tự động. Chọn thêm một người trong đó là chủ trung tâm: khi hai người trả lời khác nhau thì theo người này. Không ai được tự cấp quyền.",
    "These are the members of the control group. Tick the people who are the management: they may approve messages and switch features to automatic. Also choose one of them as the owner: when two people answer differently, the owner's answer counts. Nobody can give themselves rights.",
  ),
  membersFallback: t("Chưa lấy được danh sách thành viên từ Zalo; đang hiện những người bot đã biết.", "The member list could not be read from Zalo; showing the people the bot already knows."),
  colName: t("Tên", "Name"),
  colManagement: t("Ban quản lý", "Management"),
  isManagement: t("là ban quản lý", "is management"),
  colOwner: t("Chủ trung tâm", "Owner"),
  isOwner: t("quyết định cuối cùng", "has the last word"),
  saveRoles: t("Lưu vai trò", "Save roles"),
  groupsHeading: t("Nhóm điều khiển và nhóm thử nghiệm", "Control group and test group"),
  groupsIntro: t(
    "Bot chỉ nhận lệnh trong nhóm điều khiển, và khi thử nghiệm chỉ gửi vào nhóm thử nghiệm. Chọn từ các nhóm mà tài khoản Zalo đang tham gia.",
    "The bot takes commands only in the control group, and while testing it sends only to the test group. Choose from the groups the Zalo account is in.",
  ),
  groupsUnavailable: t("Chưa lấy được danh sách nhóm từ Zalo (có thể chưa đăng nhập). Thử lại sau khi Zalo đã kết nối.", "The group list could not be read from Zalo (perhaps not signed in). Try again once Zalo is connected."),
  notChosen: t("(chưa chọn)", "(not chosen)"),
  currentGroup: (id: string): T => t(`(nhóm đang chọn: ${id})`, `(chosen group: ${id})`),
  controlGroup: t("Nhóm điều khiển", "Control group"),
  testGroup: t("Nhóm thử nghiệm", "Test group"),
  saveGroups: t("Lưu hai nhóm", "Save both groups"),
  allowHeading: t("Danh sách được phép gửi khi thử nghiệm", "Allowed while testing"),
  testModeOn: t("Chế độ thử nghiệm: *đang bật*. Khi bật, bot chỉ gửi vào nhóm thử nghiệm và các mã dưới đây (chỉ xem; sửa trong tệp cấu hình máy).", "Test mode: *on*. While on, the bot sends only to the test group and the IDs below (view only; change them in the machine's configuration file)."),
  testModeOff: t("Chế độ thử nghiệm: *đang tắt*. Khi bật, bot chỉ gửi vào nhóm thử nghiệm và các mã dưới đây (chỉ xem; sửa trong tệp cấu hình máy).", "Test mode: *off*. When on, the bot sends only to the test group and the IDs below (view only; change them in the machine's configuration file)."),
  noExtra: t("Không có mã nào thêm.", "No extra IDs."),
  badKeyName: t("Tên khoá không hợp lệ.", "Not a valid key name."),
  noKeyValue: t("Chưa nhập giá trị cho khoá (hoặc quá dài).", "No value entered for the key (or it is too long)."),
  badExpiry: t("Ngày hết hạn không hợp lệ.", "Not a valid expiry date."),
  keySaved: (label: T): T => t(`Đã lưu ${label.vi}.`, `${label.en} saved.`),
  keyFailed: t("Không lưu được khoá. Thử lại hoặc báo Tri.", "The key could not be saved. Try again or tell Tri."),
  testAlert: t("Gửi thử báo động", "Send a test alert"),
  testAlertIntro: t("Gửi một tin thử tới Telegram của Tri bằng hai khoá đang lưu.", "Sends one test message to Tri's Telegram with the two stored keys."),
  testAlertSent: t("Đã gửi tin thử tới Telegram. Tri sẽ nhận được tin đó; nếu không nhận được, mã bot hoặc mã cuộc trò chuyện bị sai.", "The test message was sent to Telegram. Tri should receive it; if not, the bot token or the chat ID is wrong."),
  testAlertSkipped: t("Chưa gửi thử được: còn thiếu mã bot hoặc mã cuộc trò chuyện Telegram. Nhập cả hai khoá ở trên.", "No test was sent: the Telegram bot token or chat ID is missing. Enter both keys above."),
  testAlertFailed: (why: string): T => t(`Tin thử tới Telegram KHÔNG gửi được (${why}): mã bot hoặc mã cuộc trò chuyện sai, hoặc máy chưa vào mạng. Báo động sẽ không tới Tri cho tới khi sửa.`, `The test message to Telegram FAILED (${why}): the bot token or the chat ID is wrong, or the computer is offline. Alerts will not reach Tri until this is fixed.`),
  pingSent: t("Đã báo cho dịch vụ kiểm tra từ xa: đường dẫn đúng.", "The remote check service was pinged: the URL works."),
  pingFailed: (why: string): T => t(`Không báo được cho dịch vụ kiểm tra từ xa (${why}): đường dẫn có thể sai, hoặc máy chưa vào mạng.`, `The remote check ping FAILED (${why}): the URL may be wrong, or the computer is offline.`),
  notFound: t("Không tìm thấy cài đặt này.", "This setting was not found."),
  notReset: (name: T): T => t(`Mục này Tri đổi: “${name.vi}” chưa được đặt lại.`, `Tri changes this one: “${name.en}” was not reset.`),
  resetNeedsWord: (name: T): T => t(`${name.vi}: chưa gõ đúng chữ xác nhận THAY DOI (hoặc CHANGE) nên chưa đặt lại.`, `${name.en}: the confirmation word CHANGE (or THAY DOI) was not typed, so nothing was reset.`),
  resetDone: (name: T): T => t(`Đã đặt lại “${name.vi}” về mặc định.`, `“${name.en}” is back to its default.`),
  readonlyRefused: (name: T): T => t(`${name.vi}: cài đặt này chỉ xem trên trang; nhờ Tri đổi.`, `${name.en}: this setting is view-only on the page; ask Tri to change it.`),
  saveNeedsWord: (name: T): T => t(`${name.vi}: chưa gõ đúng chữ xác nhận THAY DOI (hoặc CHANGE) nên chưa lưu.`, `${name.en}: the confirmation word CHANGE (or THAY DOI) was not typed, so nothing was saved.`),
  badValue: (name: T, why: T): T => t(`${name.vi}: ${why.vi}`, `${name.en}: ${why.en}`),
  saved: (name: T): T => t(`Đã lưu “${name.vi}”.`, `“${name.en}” saved.`),
  auditReason: t("Sửa từ Bảng điều khiển", "Changed from the dashboard"),
  rolesSaved: (n: number): T => t(`Đã lưu vai trò (${n} thay đổi).`, `Roles saved (${plural(n, "change", "changes")}).`),
  sameGroup: t("Nhóm điều khiển và nhóm thử nghiệm phải là hai nhóm khác nhau.", "The control group and the test group must be two different groups."),
  groupsNotRead: t("Chưa lấy được danh sách nhóm từ Zalo nên chưa lưu được.", "The group list could not be read from Zalo, so nothing was saved."),
  groupNotListed: t("Nhóm đã chọn không nằm trong danh sách nhóm của tài khoản.", "The chosen group is not in the account's group list."),
  machineYamlFailed: t("Không ghi được tệp cấu hình máy. Báo Tri.", "The machine's configuration file could not be written. Tell Tri."),
  groupsSaved: t("Đã lưu. Nhóm điều khiển có hiệu lực ngay; nhóm thử nghiệm có hiệu lực sau khi khởi động lại bot.", "Saved. The control group applies at once; the test group applies after the bot restarts."),
} as const;

// --- Bảo trì ---------------------------------------------------------------------------------------------------------

export const LEVEL: Record<string, T> = { critical: t("Nghiêm trọng", "Critical"), warn: t("Chú ý", "Warning"), info: t("Thông tin", "Information") };

export const MAINT = {
  heading: t("Bảo trì", "Maintenance"),
  partsLabel: t("Các phần của trang Bảo trì", "Parts of the Maintenance page"),
  updateHeading: t("Cập nhật", "Update"),
  updateErrors: t("Sau lần cập nhật gần đây có lỗi", "Errors after the recent update"),
  updateErrorsFix: t("Nếu bot chạy không ổn, bấm “Quay lại bản trước”, rồi báo Tri.", "If the bot is not working well, press “Go back to the previous version”, then tell Tri."),
  noLauncher: t(
    "Không nối được với trình cập nhật (bot đang chạy ở chế độ phát triển, không qua trình khởi chạy). Hai nút dưới chưa dùng được.",
    "Cannot reach the updater (the bot runs in development mode, not through the launcher). The two buttons below do not work yet.",
  ),
  updateState: t("Tình trạng:", "State:"),
  /** "Tình trạng: <bold state> (time, from → to)". */
  updateStateLine: (tail: string): T => t(`Tình trạng: ${VALUE}${tail}`, `State: ${VALUE}${tail}`),
  noUpdateInfo: t("Chưa có thông tin cập nhật.", "No update information yet."),
  runningVersion: t("Bản đang chạy:", "Running version:"),
  lastCheck: (when: string, ago: string): T => t(`Lần kiểm tra bản mới gần nhất: ${when} (${ago}).`, `Last check for a new version: ${when} (${ago}).`),
  noNewerAt: (version: string): T => t(`Lúc đó chưa có bản nào mới hơn bản ${version}.`, `At that time there was no version newer than ${version}.`),
  /** The updater's own words go in bold at `VALUE`. */
  updaterSaid: (when: string, ago: string): T => t(`Trình cập nhật báo lúc ${when} (${ago}): ${VALUE}`, `The updater said at ${when} (${ago}): ${VALUE}`),
  recheckNote: t(
    "Bấm “Đồng ý, cập nhật” thì máy kiểm tra lại ngay và chỉ cài khi có bản mới hơn; nếu chưa có, bot vẫn chạy như cũ.",
    "Pressing “Yes, update” checks again at once and installs only if there is a newer version; if there is none, the bot keeps running as it is.",
  ),
  updateNow: t("Cập nhật bây giờ", "Update now"),
  rollback: t("Quay lại bản trước", "Go back to the previous version"),
  autoHeading: t("Tự cập nhật", "Automatic update"),
  /** The state is a whole text of its own, never a word put into a sentence. */
  autoStateOn: t("Tự cập nhật: đang bật", "Automatic update: on"),
  autoStatePaused: t("Tự cập nhật: đang tạm dừng", "Automatic update: paused"),
  autoOnDetail: (at: string): T =>
    t(
      `Mỗi ngày lúc ${at} (giờ Việt Nam) máy tự kiểm tra và cài bản mới, như khi bấm “Cập nhật bây giờ”. Hôm nào bot đang gửi tin hàng loạt thì để sang hôm sau.`,
      `Every day at ${at} (Vietnam time) the computer checks for and installs a new version, as if “Update now” were pressed. On a day the bot is sending a broadcast, it waits until the next day.`,
    ),
  autoPause: t("Tạm dừng tự cập nhật", "Pause automatic updates"),
  autoOffDetail: t("Máy chỉ cập nhật khi có người bấm “Cập nhật bây giờ”.", "The computer updates only when someone presses “Update now”."),
  autoResume: t("Bật lại tự cập nhật", "Turn automatic updates back on"),
  autoAtNote: t("Giờ tự cập nhật đổi được ở mục Cài đặt, phần “Sửa cài đặt” (Tự cập nhật, autoAt).", "The update time can be changed under Settings, “Change settings” (Automatic update, autoAt)."),
  backupHeading: t("Sao lưu và khôi phục", "Backup and restore"),
  backupNow: t("Sao lưu ngay", "Back up now"),
  noBackups: t("Chưa có bản sao lưu nào.", "No backups yet."),
  colFile: t("Tệp", "File"),
  colAt: t("Lúc", "When"),
  colSize: t("Cỡ", "Size"),
  receiveHeading: t("Nhận dữ liệu từ máy cũ (làm trên máy mới)", "Receive the data from the old computer (on the new one)"),
  receiveIntro: t(
    "Chọn tệp chuyển máy (linglot-move-….lglbk) đã chép từ máy cũ, ví dụ trong USB hoặc thư mục Tải về, rồi bấm “Tải tệp chuyển máy lên”. Sau đó dùng “Khôi phục từ một bản sao lưu” bên dưới.",
    "Choose the machine-move file (linglot-move-….lglbk) copied from the old computer, for example on a USB stick or in Downloads, then press “Upload the move file”. Then use “Restore from a backup” below.",
  ),
  moveFile: t("Tệp chuyển máy", "Machine-move file"),
  upload: t("Tải tệp chuyển máy lên", "Upload the move file"),
  needsJs: t("Cần bật JavaScript trong trình duyệt để tải tệp lên.", "JavaScript must be on in the browser to upload the file."),
  restoreFold: t("Khôi phục từ một bản sao lưu", "Restore from a backup"),
  restoreWarn: t("Khôi phục thay toàn bộ dữ liệu hiện tại bằng bản đã chọn. Dữ liệu sau thời điểm đó sẽ mất.", "Restoring replaces all current data with the chosen copy. Data after that time is lost."),
  restoreFile: t("Bản sao lưu", "Backup"),
  restorePass: t("Mật khẩu của bản sao lưu (nếu có)", "The backup's password (if any)"),
  restoreWord: t("Gõ chữ KHOI PHUC (hoặc RESTORE) để xác nhận", "Type RESTORE (or KHOI PHUC) to confirm"),
  restore: t("Khôi phục", "Restore"),
  restoreUnavailable: t(
    "Khôi phục cần dừng bot trước, nên không làm được từ trang này. Nhờ Tri chạy lệnh khôi phục với một trong các tệp ở bảng trên.",
    "Restoring needs the bot stopped first, so it cannot be done from this page. Ask Tri to run the restore command with one of the files in the table above.",
  ),
  moveHeading: t("Chuyển máy", "Move to another computer"),
  moveFold: t("Chuyển bot sang máy tính khác", "Move the bot to another computer"),
  moveWarn: t(
    "Bot sẽ tạo một tệp mã hoá chứa mọi dữ liệu và khoá, rồi dừng và không chạy lại trên máy này. Ghi nhớ mật khẩu: mất mật khẩu thì không mở được tệp.",
    "The bot makes an encrypted file with all data and keys, then stops and never runs on this computer again. Remember the password: without it the file cannot be opened.",
  ),
  movePass: t("Mật khẩu cho tệp chuyển máy (ít nhất 8 ký tự)", "Password for the move file (at least 8 characters)"),
  movePass2: t("Nhập lại mật khẩu", "Enter the password again"),
  moveWord: t("Gõ chữ CHUYEN MAY (hoặc MOVE) để xác nhận", "Type MOVE (or CHUYEN MAY) to confirm"),
  move: t("Chuyển máy", "Move computer"),
  moveUnavailable: t("Chuyển máy chưa dùng được từ trang này. Nhờ Tri chạy lệnh sao lưu để chuyển máy.", "Moving is not available from this page. Ask Tri to run the backup command for a move."),
  pausedHeading: t("Công việc bị tạm dừng", "Paused jobs"),
  noPaused: t("Không có công việc nào bị tạm dừng.", "No job is paused."),
  pausedIntro: t(
    "Bot tạm dừng một công việc định kỳ khi nó lỗi nhiều lần liên tiếp. Khi lỗi đã được sửa (hoặc Tri bảo làm), bấm “Chạy lại”: công việc chạy lại từ lần hẹn giờ kế tiếp.",
    "The bot pauses a scheduled job when it fails several times in a row. Once the error is fixed (or Tri says so), press “Run again”: the job runs again from its next scheduled time.",
  ),
  colJob: t("Công việc", "Job"),
  colReason: t("Lý do", "Reason"),
  ofClass: (cls: string): T => t(` (lớp ${cls})`, ` (class ${cls})`),
  pausedReason: (failures: string | undefined): T =>
    failures ? t(`Lỗi ${failures} lần liên tiếp (chi tiết trong nhật ký và gói báo lỗi)`, `Failed ${failures} times in a row (details in the log and the problem report)`) : t("Lỗi nhiều lần liên tiếp", "Failed several times in a row"),
  runAgain: t("Chạy lại", "Run again"),
  errorsHeading: t("Lỗi và cảnh báo gần đây", "Recent errors and alerts"),
  noAlerts: t("Chưa có cảnh báo nào.", "No alerts yet."),
  colLevel: t("Mức", "Level"),
  colText: t("Nội dung", "Details"),
  supportHeading: t("Báo lỗi cho Tri", "Report a problem to Tri"),
  supportIntro: t(
    "Bấm “Báo lỗi cho Tri” để tạo gói báo lỗi: nhật ký 3 ngày gần nhất, tình trạng bot và kết quả kiểm tra máy. Không có tin nhắn, khoá hay mật khẩu. Gói cũng được gửi qua e-mail nếu đã cài e-mail báo động.",
    "Press “Report a problem to Tri” to make a problem report: the last 3 days of logs, the bot's state and the computer check. No messages, keys or passwords. It is also e-mailed if alert e-mail is set up.",
  ),
  support: t("Báo lỗi cho Tri", "Report a problem to Tri"),
  /** The file name goes in bold at `VALUE` (`sayWith`). */
  latestBundle: (size: string, when: string): T => t(`Gói gần nhất: ${VALUE} (${size}, tạo lúc ${when}).`, `Latest report: ${VALUE} (${size}, made at ${when}).`),
  downloadBundle: t("Tải gói báo lỗi về", "Download the problem report"),
  bundleHow: t(
    "Trình duyệt lưu tệp vào thư mục Tải về (Downloads). Mở Zalo, vào cuộc trò chuyện với Tri và gửi tệp này cho Tri qua Zalo (bấm biểu tượng kẹp giấy, chọn tệp).",
    "The browser saves the file in Downloads. Open Zalo, go to the chat with Tri and send him the file (press the paper-clip icon, choose the file).",
  ),
  noBundle: t("Chưa có gói báo lỗi nào.", "No problem report yet."),
  confirmUpdateTitle: t("Xác nhận cập nhật", "Confirm the update"),
  confirmUpdateHeading: t("Cập nhật bây giờ?", "Update now?"),
  confirmUpdateWarn: t("Bot sẽ dừng, cập nhật rồi khởi động lại.", "The bot will stop, update and start again."),
  confirmDowntime: t("Mất vài phút, trong thời gian đó bot không trả lời.", "It takes a few minutes, during which the bot does not answer."),
  notesHeading: t("Ghi chú cập nhật", "Update notes"),
  noNotes: t("Chưa có ghi chú.", "No notes yet."),
  noNewVersion: t("Trình cập nhật chưa báo bản mới nào.", "The updater has not reported a new version."),
  confirmUpdateYes: t("Đồng ý, cập nhật", "Yes, update"),
  updateRequested: t("Đã yêu cầu cập nhật. Xem tình trạng ở mục Cập nhật.", "The update was requested. See its state under Update."),
  launcherMissing: t("Không gửi được yêu cầu: bot không chạy qua trình khởi chạy.", "The request could not be sent: the bot does not run through the launcher."),
  confirmRollbackTitle: t("Xác nhận quay lại bản trước", "Confirm going back to the previous version"),
  confirmRollbackHeading: t("Quay lại bản trước?", "Go back to the previous version?"),
  confirmRollbackWarn: t("Bot sẽ dừng, chạy lại bằng phiên bản cũ và khởi động lại.", "The bot will stop, switch to the old version and start again."),
  confirmRollbackYes: t("Đồng ý, quay lại bản trước", "Yes, go back to the previous version"),
  rollbackRequested: t("Đã yêu cầu quay lại bản trước.", "Going back to the previous version was requested."),
  autoResumed: t("Đã bật lại tự cập nhật.", "Automatic updates are on again."),
  autoPaused: t("Đã tạm dừng tự cập nhật. Bấm “Bật lại tự cập nhật” khi muốn máy tự cập nhật lại.", "Automatic updates are paused. Press “Turn automatic updates back on” when the computer should update by itself again."),
  backedUp: (size: string): T => t(`Đã sao lưu (${size}).`, `Backed up (${size}).`),
  backupFailed: t("Sao lưu không thành công. Bấm “Báo lỗi cho Tri”.", "The backup failed. Press “Report a problem to Tri”."),
  noSuchBackup: t("Không chọn được bản sao lưu này.", "This backup cannot be chosen."),
  restoreNeedsWord: t("Chưa gõ đúng chữ xác nhận KHOI PHUC (hoặc RESTORE) nên chưa khôi phục.", "The confirmation word RESTORE (or KHOI PHUC) was not typed, so nothing was restored."),
  restored: t("Đã khôi phục. Nếu bot chưa tự chạy lại, khởi động lại bot.", "Restored. If the bot has not started again by itself, restart it."),
  restoreFailed: t("Khôi phục không thành công (sai mật khẩu hoặc tệp hỏng). Dữ liệu hiện tại chưa bị đổi.", "The restore failed (wrong password or a damaged file). The current data has not changed."),
  moveNeedsWord: t("Chưa gõ đúng chữ xác nhận CHUYEN MAY (hoặc MOVE) nên chưa chuyển.", "The confirmation word MOVE (or CHUYEN MAY) was not typed, so nothing was moved."),
  passTooShort: t("Mật khẩu cần ít nhất 8 ký tự.", "The password needs at least 8 characters."),
  passMismatch: t("Hai lần nhập mật khẩu không giống nhau.", "The two passwords are not the same."),
  moved: t("Đã tạo tệp chuyển máy. Bot đã dừng trên máy này.", "The move file is made. The bot has stopped on this computer."),
  moveFailed: t("Chuyển máy không thành công. Bấm “Báo lỗi cho Tri”.", "The move failed. Press “Report a problem to Tri”."),
  doctorFailed: (why: string): T => t(`Không chạy được kiểm tra máy: ${why}`, `The computer check could not run: ${why}`),
  supportSubject: (version: string): T => t(`Báo lỗi từ Bảng điều khiển (${version})`, `Problem report from the dashboard (${version})`),
  supportBody: t("Gói báo lỗi đính kèm: nhật ký 3 ngày, tình trạng bot, kết quả kiểm tra máy.", "Problem report attached: 3 days of logs, the bot's state, the computer check."),
  supportSent: t("Đã gửi gói báo lỗi cho Tri qua e-mail. Có thể tải gói về bên dưới để gửi thêm qua Zalo.", "The problem report was e-mailed to Tri. You can also download it below and send it over Zalo."),
  supportMade: (size: string, mailFailed: boolean): T =>
    t(
      `Đã tạo gói báo lỗi (${size}). ${mailFailed ? "Gửi e-mail không được, " : "Chưa cài e-mail, "}hãy bấm “Tải gói báo lỗi về” bên dưới rồi gửi tệp cho Tri qua Zalo.`,
      `The problem report is made (${size}). ${mailFailed ? "E-mailing it failed, so " : "E-mail is not set up, so "}press “Download the problem report” below and send the file to Tri over Zalo.`,
    ),
  supportFailed: t("Không tạo được gói báo lỗi. Chụp màn hình trang này gửi Tri.", "The problem report could not be made. Send Tri a screenshot of this page."),
  noSuchJob: t("Không tìm thấy công việc bị tạm dừng này.", "This paused job was not found."),
  jobResumed: (job: string, next: string | undefined): T => t(`Đã bật lại công việc ${job}.${next ? ` Lần chạy tới: ${next}.` : ""}`, `Job ${job} is on again.${next ? ` Next run: ${next}.` : ""}`),
  noBundleHeading: t("Chưa có gói báo lỗi", "No problem report yet"),
  noBundleText: t("Bấm “Báo lỗi cho Tri” ở mục Bảo trì trước.", "Press “Report a problem to Tri” under Maintenance first."),
  maintenanceLink: t("Mở mục Bảo trì", "Open Maintenance"),
  stillRunning: t("Bot trên máy này vẫn đang chạy", "The bot on this computer is still running"),
  stillRunningDetail: t(
    "Đã đánh dấu chuyển máy nhưng bot chưa dừng được, nên chưa đưa tệp chuyển máy ra. Nhắn Tri ngay (chụp màn hình trang này); đừng khởi động lại máy và đừng cài bot ở máy mới cho tới khi Tri trả lời.",
    "The move is marked but the bot has not stopped, so the move file is not handed out. Message Tri now (with a screenshot of this page); do not restart the computer and do not install the bot on the new one until Tri answers.",
  ),
  noMoveFile: t("Không có tệp chuyển máy", "No move file"),
  noMoveFileText: t("Chưa có tệp chuyển máy nào trên máy này.", "There is no move file on this computer."),
  movedHeading: t("Đã tạo tệp chuyển máy", "The move file is made"),
  movedStopped: t("Bot đã dừng trên máy này", "The bot has stopped on this computer"),
  movedStoppedDetail: t("Bot không nhận và không gửi tin nữa, và sẽ không chạy lại trên máy này.", "The bot no longer receives or sends messages, and will not run on this computer again."),
  /** The file name goes in bold at `VALUE` (`sayWith`). */
  movedStep1: (size: string): T => t(`Bấm “Tải tệp chuyển máy về”. Trình duyệt lưu tệp ${VALUE} (${size}) vào thư mục Tải về (Downloads).`, `Press “Download the move file”. The browser saves ${VALUE} (${size}) in Downloads.`),
  movedStep2: t("Chép tệp đó từ thư mục Tải về sang USB.", "Copy that file from Downloads to a USB stick."),
  movedStep3: t("Khi đã chép xong, bấm “Tắt hẳn bot trên máy này”.", "Once it is copied, press “Switch the bot off for good on this computer”."),
  downloadMove: t("Tải tệp chuyển máy về", "Download the move file"),
  moveFileMissing: t("Không tìm thấy tệp chuyển máy", "The move file was not found"),
  moveFileMissingDetail: t("Chụp màn hình trang này gửi Tri.", "Send Tri a screenshot of this page."),
  moveEncrypted: t("Tệp đã được mã hoá bằng mật khẩu chuyển máy; không có mật khẩu thì không mở được.", "The file is encrypted with the move password; it cannot be opened without it."),
  finish: t("Tắt hẳn bot trên máy này", "Switch the bot off for good on this computer"),
  finishedHeading: t("Đã chuyển máy", "Moved"),
  finishedText: t("Bot trên máy này đã dừng. Có thể đóng trang này.", "The bot on this computer has stopped. You can close this page."),
  notFinishedHeading: t("Chưa tắt hẳn được", "Not switched off for good yet"),
  notFinishedText: t("Bot đã dừng nhưng chưa tắt hẳn được. Khởi động lại máy tính một lần; bot sẽ không chạy lại trên máy này.", "The bot has stopped but could not be switched off for good. Restart the computer once; the bot will not run on this computer again."),
  finishingHeading: t("Đang tắt hẳn bot trên máy này", "Switching the bot off for good on this computer"),
  finishingText: t("Có thể đóng trang này. Bảng điều khiển trên máy này sẽ không mở được nữa; đó là bình thường.", "You can close this page. The dashboard on this computer will not open any more; that is normal."),
} as const;

/** The status page's list of what the bot is waiting for or about to do. */
export const WAITING = {
  heading: t("Đang chờ", "Waiting"),
  none: t("Không có việc gì đang chờ: không mã #A nào chờ duyệt, không đợt gửi hàng loạt nào đang chạy.", "Nothing is waiting: no #A code to approve, no broadcast in progress."),
  approvals: (codes: string): T => t(`Đang chờ duyệt: ${codes}. Trả lời trong nhóm điều hành, ví dụ “#A1 ok” hoặc “#A1 không”.`, `Waiting for approval: ${codes}. Answer in the control group, for example “#A1 ok” or “#A1 no”.`),
  broadcast: (sent: number, total: number): T => t(`Đang gửi hàng loạt: ${sent}/${total} nhóm đã nhận.`, `Broadcast in progress: ${sent}/${total} group(s) have received it.`),
  stopped: (at: string): T => t(
    `Đang dừng gửi (từ ${at}): bot chỉ gửi vào nhóm điều hành. Bấm “Cho Vinh gửi lại” bên dưới, hoặc gõ “tiếp tục gửi” trong nhóm điều hành.`,
    `Sending is stopped (since ${at}): the bot writes only to the control group. Press “Let Vinh send again” below, or type “resume sending” in the control group.`,
  ),
  stopHeading: t("Dừng toàn bộ Vinh", "Stop Vinh"),
  stopIntro: t(
    "Vinh ngừng gửi ngay vào mọi nhóm, trừ nhóm điều hành. Tin đang chờ được giữ lại; đợt gửi hàng loạt đang chạy bị hủy.",
    "Vinh stops writing to every group at once, except the control group. Waiting messages are kept; a running broadcast is cancelled.",
  ),
  stop: t("Dừng gửi", "Stop sending"),
  resumeIntro: t("Vinh gửi lại như thường, kể cả các tin đang chờ còn hạn.", "Vinh sends as usual again, including waiting messages still in time."),
  resume: t("Cho Vinh gửi lại", "Let Vinh send again"),
  stopDone: t("Đã dừng gửi.", "Sending is stopped."),
  resumeDone: t("Vinh đã gửi lại như thường.", "Vinh sends as usual again."),
} as const;

/** Choosing the control and test groups, and who holds the management role (Cài đặt). */
export const PICK = {
  /** An option of the group pickers: name, size and what the bot takes the group to be. */
  option: (name: string, members: number, kind: T): T => t(`${name} (${members} thành viên, ${kind.vi})`, `${name} (${plural(members, "member", "members")}, ${kind.en})`),
  onlySafe: t(
    "Danh sách không có nhóm lớp chính, nhóm giáo viên của lớp, nhóm riêng của học viên hay nhóm 1-1: những nhóm có phụ huynh và học viên không bao giờ được chọn ở đây. Đổi nhóm cần gõ chữ xác nhận.",
    "The lists leave out main class groups, class teacher groups, students' private groups and 1-1 groups: groups with parents and students can never be chosen here. Changing a group needs the confirmation word.",
  ),
  refused: (name: string, kind: T): T => t(
    `“${name}” là ${kind.vi} nên không chọn làm nhóm điều khiển hay nhóm thử nghiệm được. Chưa lưu gì; chọn một nhóm khác.`,
    `“${name}” is a ${kind.en}, so it cannot be the control group or the test group. Nothing was saved; choose another group.`,
  ),
  needsWord: t(
    "Nhóm điều khiển và nhóm thử nghiệm: chưa gõ đúng chữ xác nhận THAY DOI (hoặc CHANGE) nên chưa lưu.",
    "Control group and test group: the confirmation word CHANGE (or THAY DOI) was not typed, so nothing was saved.",
  ),
  /** `control` and `test` are "“name” (3 thành viên)" in each language, or "(chưa chọn)". */
  saved: (control: T, test: T): T => t(
    `Đã lưu: nhóm điều khiển ${control.vi}, nhóm thử nghiệm ${test.vi}. Có hiệu lực ngay.`,
    `Saved: control group ${control.en}, test group ${test.en}. They apply at once.`,
  ),
  chosen: (name: string, members: number): T => t(`“${name}” (${members} thành viên)`, `“${name}” (${plural(members, "member", "members")})`),
  testModeRestart: t(
    "Chế độ thử nghiệm đang bật: danh sách được phép gửi chỉ nhận nhóm thử nghiệm mới sau khi khởi động lại bot.",
    "Test mode is on: the list of groups allowed while testing takes the new test group only after the bot restarts.",
  ),
  strays: (n: number, names: string): T => t(
    `${n} người có quyền ban quản lý nhưng không ở nhóm điều khiển mới: ${names}. Nếu họ không còn là ban quản lý, bỏ dấu ở phần “Người và vai trò” rồi bấm “Lưu vai trò”.`,
    `${plural(n, "person holds", "people hold")} the management role but ${n === 1 ? "is" : "are"} not in the new control group: ${names}. If they are no longer management, untick them under “People and roles” and press “Save roles”.`,
  ),
  notInGroup: t("không còn trong nhóm điều khiển", "no longer in the control group"),
  holdersIntro: t(
    "Những người dưới đây còn quyền ban quản lý nhưng không ở nhóm điều khiển. Bỏ dấu rồi bấm “Lưu vai trò” để lấy lại quyền; trang này không cấp lại quyền cho người ngoài nhóm.",
    "The people below still hold the management role but are not in the control group. Untick and press “Save roles” to take it away; this page never gives the role back to someone outside the group.",
  ),
  noManagement: t(
    "Chưa ai là ban quản lý. Đánh dấu những người quản lý rồi bấm “Lưu vai trò”: chỉ họ được ra lệnh cho bot và duyệt tin.",
    "Nobody is management yet. Tick the people who manage, then press “Save roles”: only they may give the bot commands and approve messages.",
  ),
} as const;

/** Restore and move safety (machine, restore, updates). */
export const SAFE = {
  restoreKeepNote: t(
    "Trước khi khôi phục, bot tự lưu dữ liệu hiện tại thành một tệp linglot-truoc-khoi-phuc-….tar.gz; nếu chọn nhầm, khôi phục lại tệp đó theo cách này. Tin chưa gửi trong bản đã chọn sẽ bị bỏ để không gửi trùng.",
    "Before restoring, the bot keeps the current data as a file linglot-truoc-khoi-phuc-….tar.gz; if you chose the wrong one, restore that file the same way. Unsent messages in the chosen copy are dropped so nothing is sent twice.",
  ),
  restoredKept: (name: string): T =>
    t(`Đã khôi phục. Dữ liệu ngay trước đó được giữ trong tệp ${name}; khôi phục tệp đó nếu cần quay lại.`, `Restored. The data from just before is kept in the file ${name}; restore that file to go back.`),
} as const;

/** Long operations (restore, machine move): one at a time, and an answer that needs no database. */
export const BUSY = {
  working: t("Đang làm, đừng đóng trang và đừng bấm lại.", "Working; do not close the page or press again."),
  again: t("Đang khôi phục hoặc đang tạo tệp chuyển máy. Chờ việc đó xong, đừng bấm lại.", "A restore or a move file is already in progress. Wait for it to finish; do not press again."),
  restarting: t("Bot đang khởi động lại. Chờ khoảng 1 phút rồi mở lại Bảng điều khiển.", "The bot is restarting. Wait about 1 minute, then open the dashboard again."),
  restoreDoneHeading: t("Đã khôi phục", "Restored"),
  restoreDoneNext: t("Bot đang khởi động lại trên dữ liệu đã khôi phục. Chờ khoảng 1 phút rồi bấm nút bên dưới.", "The bot is restarting on the restored data. Wait about 1 minute, then press the button below."),
  restoreFailedHeading: t("Khôi phục không thành công", "The restore failed"),
  restoreFailedNext: (file: string): T =>
    t(
      `Bot đang khởi động lại trên dữ liệu cũ. Chờ khoảng 1 phút, bấm nút bên dưới, chọn lại tệp ${file} (không chọn tệp linglot-truoc-khoi-phuc-…), kiểm tra lại mật khẩu rồi khôi phục lại.`,
      `The bot is restarting on the old data. Wait about 1 minute, press the button below, choose the file ${file} again (not a linglot-truoc-khoi-phuc-… file), check the password and restore again.`,
    ),
  reopen: t("Mở lại Bảng điều khiển", "Open the dashboard again"),
  restoreNotStarted: t(
    "Chưa khôi phục: tệp này cần mật khẩu, hoặc bot chưa lưu được dữ liệu hiện tại. Dữ liệu chưa bị đổi. Nhập mật khẩu rồi thử lại; nếu vẫn không được, nhắn Tri.",
    "Nothing was restored: this file needs its password, or the bot could not keep the current data first. The data has not changed. Enter the password and try again; if it still fails, message Tri.",
  ),
} as const;

/** Going back to the previous version: where to, once, and what the nightly update does afterwards. */
export const ROLLBACK = {
  fromTo: (from: string, to: string): T => t(`Bot sẽ quay lại từ bản ${from} về bản ${to}.`, `The bot goes back from version ${from} to version ${to}.`),
  holdNote: t(
    "Sau đó tự cập nhật hằng đêm sẽ bỏ qua bản đang dùng cho tới khi có bản mới hơn. Muốn cài lại bản này, bấm “Cập nhật bây giờ”.",
    "Afterwards the nightly automatic update skips the current version until a newer one comes out. To install it again, press “Update now”.",
  ),
  none: t("Không có bản cũ hơn trên máy để quay lại.", "There is no older version on this computer to go back to."),
  busy: t("Đang có một lần cập nhật hoặc quay lại; chờ xong rồi xem lại mục Cập nhật.", "An update or rollback is already running; wait for it to finish, then look at Update again."),
  already: (version: string): T => t(`Bot đã chạy bản ${version}, nên không quay lại thêm. Xem tình trạng ở mục Cập nhật.`, `The bot already runs version ${version}, so it does not go back further. See the state under Update.`),
} as const;

/** "Tắt hẳn bot trên máy này": only once the move file was downloaded, and with a typed word. */
export const FINISH = {
  notDownloaded: t("Chưa tải tệp chuyển máy về. Bấm “Tải tệp chuyển máy về” trước, chép tệp sang USB, rồi mới tắt hẳn.", "The move file has not been downloaded. Press “Download the move file” first, copy it to a USB stick, then switch off."),
  downloading: t("Tệp chuyển máy đang tải về. Chờ tải xong rồi mới tắt hẳn.", "The move file is still downloading. Wait until it has finished, then switch off."),
  confirmHeading: t("Đã chép tệp chuyển máy sang USB chưa?", "Is the move file copied to a USB stick?"),
  confirmText: t("Sau bước này Bảng điều khiển trên máy này không mở được nữa, nên không tải tệp chuyển máy được nữa.", "After this the dashboard on this computer does not open any more, so the move file can no longer be downloaded."),
  word: t("Gõ chữ DA CHEP (hoặc COPIED) để xác nhận", "Type COPIED (or DA CHEP) to confirm"),
  wrongWord: t("Chưa gõ đúng chữ xác nhận DA CHEP (hoặc COPIED) nên chưa tắt.", "The confirmation word COPIED (or DA CHEP) was not typed, so nothing was switched off."),
  notYet: t("Chưa, quay lại", "Not yet, go back"),
} as const;

/** A backup from another computer: its Zalo session is not brought over (two bots on one account). */
export const TWIN = {
  heading: t("Phiên Zalo không được mang sang", "The Zalo session was not brought over"),
  detail: t(
    "Bản sao lưu này từ máy khác nên phiên Zalo không được mang sang, để hai máy không cùng chạy một tài khoản. Tắt hẳn bot ở máy cũ, rồi quét mã QR ở mục Zalo.",
    "This backup comes from another computer, so its Zalo session was not brought over: two computers must not run one account. Switch the bot off on the old computer, then scan the QR code on the Zalo page.",
  ),
} as const;

/** Signing in to the dashboard with its password (and the one-time code printed on the machine). */
export const LOGIN = {
  title: t("Đăng nhập", "Sign in"),
  heading: t("Đăng nhập Bảng điều khiển", "Sign in to the dashboard"),
  password: t("Mật khẩu", "Password"),
  submit: t("Đăng nhập", "Sign in"),
  wrong: t("Mật khẩu chưa đúng. Thử lại, hoặc bấm “Quên mật khẩu?” bên dưới.", "The password is not right. Try again, or press “Forgot the password?” below."),
  wait: (hhmm: string): T =>
    t(`Đã sai nhiều lần nên tạm khoá đăng nhập đến ${hhmm}. Chờ rồi thử lại, hoặc dùng “Quên mật khẩu?”.`, `Too many wrong tries, so signing in is paused until ${hhmm}. Wait and try again, or use “Forgot the password?”.`),
  busy: t("Đang có quá nhiều lần thử đăng nhập. Thử lại sau ít phút, hoặc dùng “Quên mật khẩu?” với mã một lần lấy trên máy.", "There are too many sign-in attempts right now. Try again shortly, or use “Forgot the password?” with a one-time code from the computer."),
  noPassword: t(
    "Bảng điều khiển chưa có mật khẩu. Trên máy chạy bot, mở Bảng điều khiển bằng biểu tượng trên màn hình nền rồi đặt mật khẩu ở mục Cài đặt, phần “Mật khẩu Bảng điều khiển”. Trên máy chủ: chạy lệnh admin set-password (xem hướng dẫn cài đặt).",
    "The dashboard has no password yet. On the bot's computer, open the dashboard with the icon on the desktop and set one under Settings, “Dashboard password”. On a server: run the admin set-password command (see the installation guide).",
  ),
  forgotLink: t("Quên mật khẩu?", "Forgot the password?"),
  forgotTitle: t("Đặt lại mật khẩu", "Reset the password"),
  forgotIntro: t(
    "Trang này chỉ dùng được trên chính máy chạy bot. Trên máy đó, mở cửa sổ lệnh trong thư mục bot và chạy: node bot.mjs admin reset-password, rồi nhập mã nó in ra và mật khẩu mới ở đây. Mã có hiệu lực 15 phút, dùng một lần.",
    "This page works only on the bot's own computer. There, open a command window in the bot's folder and run: node bot.mjs admin reset-password, then enter the code it prints and a new password here. The code works for 15 minutes, once.",
  ),
  onlyHere: t(
    "Quên mật khẩu chỉ đặt lại được trên chính máy hoặc máy chủ chạy bot. Trên máy tính: mở Bảng điều khiển ở chính máy đó, bấm “Quên mật khẩu?” và làm theo. Trên máy chủ: người có quyền vào máy chủ chạy docker compose exec -it linglot node /app/bot.mjs admin set-password để đặt mật khẩu mới.",
    "A forgotten password can be reset only on the computer or server that runs the bot. On a computer: open the dashboard on that computer itself, press “Forgot the password?” and follow it. On a server: someone with access to the server runs docker compose exec -it linglot node /app/bot.mjs admin set-password to set a new password.",
  ),
  code: t("Mã một lần", "One-time code"),
  newPassword: t("Mật khẩu mới (ít nhất 8 ký tự)", "New password (at least 8 characters)"),
  again: t("Nhập lại mật khẩu mới", "The new password again"),
  current: t("Mật khẩu hiện tại", "Current password"),
  resetSubmit: t("Đặt mật khẩu mới", "Set the new password"),
  badCode: t("Mã chưa đúng hoặc đã hết hạn. Chạy lại lệnh trên máy để lấy mã mới.", "The code is wrong or has expired. Run the command on the computer again for a new one."),
  short: t("Mật khẩu cần ít nhất 8 ký tự.", "The password needs at least 8 characters."),
  long: t("Mật khẩu quá dài (tối đa 200 ký tự).", "The password is too long (200 characters at most)."),
  mismatch: t("Hai lần nhập mật khẩu mới không giống nhau.", "The two new passwords are not the same."),
  saved: t("Đã lưu mật khẩu mới. Mọi trình duyệt khác đã bị đăng xuất.", "The new password is saved. Every other browser has been signed out."),
  backToLogin: t("Quay lại đăng nhập", "Back to sign in"),
  logout: t("Đăng xuất", "Sign out"),
  loggedOut: t("Đã đăng xuất.", "Signed out."),
  sectionHeading: t("Mật khẩu Bảng điều khiển", "Dashboard password"),
  sectionIntroSet: t(
    "Có mật khẩu rồi: mở Bảng điều khiển từ bất kỳ trình duyệt nào đến được máy này và đăng nhập. Đổi mật khẩu sẽ đăng xuất mọi trình duyệt khác.",
    "A password is set: open the dashboard from any browser that can reach this computer and sign in. Changing it signs every other browser out.",
  ),
  sectionIntroNone: t(
    "Chưa có mật khẩu: chỉ mở được Bảng điều khiển bằng biểu tượng trên chính máy này. Đặt mật khẩu để mở từ máy khác hoặc khi bot chạy trên máy chủ.",
    "No password yet: the dashboard opens only with the icon on this computer. Set a password to open it from elsewhere, or when the bot runs on a server.",
  ),
  change: t("Đổi mật khẩu", "Change the password"),
  setFirst: t("Đặt mật khẩu", "Set the password"),
  wrongCurrent: t("Mật khẩu hiện tại chưa đúng, nên chưa đổi.", "The current password is not right, so nothing changed."),
} as const;

/** The first-run setup page (`/thiet-lap`): four steps, each in plain words. */
export const SETUP = {
  title: t("Thiết lập", "Setup"),
  heading: t("Thiết lập ban đầu", "First-time setup"),
  intro: t(
    "Bốn bước để bot bắt đầu làm việc. Bước nào xong sẽ hiện dấu ✔; bước không bắt buộc có thể bỏ qua và làm sau ở mục Cài đặt.",
    "Four steps to get the bot working. A finished step shows ✔; optional steps can be skipped and done later under Settings.",
  ),
  done: t("Xong", "Done"),
  todo: t("Cần làm", "To do"),
  skipped: t("Đã bỏ qua", "Skipped"),
  optional: t("không bắt buộc", "optional"),
  skip: t("Bỏ qua bước này", "Skip this step"),
  stepZalo: t("Bước 1. Đăng nhập Zalo", "Step 1. Sign in to Zalo"),
  zaloDone: (name: string | undefined): T => t(`Bot đã nối với Zalo${name ? ` (tài khoản ${name})` : ""}.`, `The bot is connected to Zalo${name ? ` (account ${name})` : ""}.`),
  zaloWaiting: t("Đang chờ mã QR từ Zalo. Trang tự tải lại sau vài giây.", "Waiting for the QR code from Zalo. The page reloads in a few seconds."),
  zaloMore: t("Gặp khó? Mở trang Zalo để xem lý do và các cách đăng nhập khác.", "Stuck? Open the Zalo page for the reason and the other ways to sign in."),
  openZalo: t("Mở trang Zalo", "Open the Zalo page"),
  stepGroups: t("Bước 2. Chọn nhóm điều khiển và ban quản lý", "Step 2. Choose the control group and the management"),
  groupsFirst: t("Làm bước 1 trước: bot cần nối Zalo mới đọc được danh sách nhóm.", "Do step 1 first: the bot needs Zalo to read the list of groups."),
  groupsIntro: t(
    "Nhóm điều khiển là nhóm Zalo của ban quản lý, nơi bot báo cáo và nhận lệnh. Nhóm thử nghiệm (không bắt buộc) là nơi bot gửi thử trước khi gửi thật. Danh sách không có nhóm lớp, nhóm riêng hay nhóm 1-1.",
    "The control group is the management's Zalo group, where the bot reports and takes commands. The test group (optional) is where the bot tries things before sending for real. The list holds no class, private or 1-1 groups.",
  ),
  saveGroups: t("Lưu nhóm", "Save the groups"),
  groupsChosen: (name: string): T => t(`Nhóm điều khiển: “${name}”.`, `Control group: “${name}”.`),
  changeLater: t("Đổi nhóm sau này ở mục Cài đặt, phần “Nhóm và người”.", "Change the groups later under Settings, “Groups and people”."),
  peopleIntro: t(
    "Ai là ban quản lý? Đánh dấu những người được ra lệnh cho bot (thường là chủ trung tâm và người điều hành). Ít nhất một người.",
    "Who is management? Tick the people who may give the bot commands (usually the owner and the coordinator). At least one person.",
  ),
  noManagementYet: t("Chưa ai là ban quản lý: bot chưa nhận lệnh của ai.", "Nobody is management yet: the bot takes nobody's commands."),
  managementCount: (n: number): T => t(`${n} người là ban quản lý.`, `${n} ${n === 1 ? "person is" : "people are"} management.`),
  saveRoles: t("Lưu ban quản lý", "Save the management"),
  stepAlerts: t("Bước 3. Báo động qua Telegram", "Step 3. Alerts on Telegram"),
  alertsIntro: t(
    "Khi bot gặp sự cố (mất Zalo, máy đầy ổ đĩa…), bot nhắn ngay qua Telegram cho Tri. Cần mã bot Telegram và mã cuộc trò chuyện; Tri đưa hai mã này.",
    "When the bot runs into trouble (Zalo lost, a full disk…), it messages Tri on Telegram at once. It needs the Telegram bot token and the chat id; Tri gives both.",
  ),
  alertsDone: t("Đã có mã Telegram.", "The Telegram keys are set."),
  saveAlerts: t("Lưu và gửi thử", "Save and send a test"),
  stepFinish: t("Bước 4. Hoàn tất", "Step 4. Finish"),
  passwordIntro: t(
    "Đặt mật khẩu để mở Bảng điều khiển từ máy khác (hoặc khi bot chạy trên máy chủ). Trên máy này, biểu tượng trên màn hình nền vẫn mở được không cần mật khẩu.",
    "Set a password to open the dashboard from another computer (or when the bot runs on a server). On this computer, the desktop icon still opens it without one.",
  ),
  passwordDone: t("Đã có mật khẩu Bảng điều khiển.", "The dashboard password is set."),
  finishNotYet: t("Còn bước 1 hoặc 2 chưa xong. Bot chỉ bắt đầu làm việc khi đã có nhóm điều khiển.", "Step 1 or 2 is not finished. The bot starts working only once the control group is chosen."),
  finishReady: t("Xong! Bot đã sẵn sàng. Các tính năng gửi cho phụ huynh vẫn ở chế độ nháp cho tới khi cô bật ở mục Tính năng.", "Done! The bot is ready. Features that send to families stay in draft mode until you switch them on under Features."),
  goStatus: t("Mở trang Trạng thái", "Open the Status page"),
  reopen: t("Mở lại “Thiết lập ban đầu”", "Open “First-time setup” again"),
  reopenNote: t("Trang này đi lần lượt qua Zalo, nhóm, ban quản lý, báo động và mật khẩu.", "That page walks through Zalo, the groups, the management, alerts and the password."),
  firstChoice: t("Nhóm đã chọn rồi: đổi ở mục Cài đặt (cần gõ THAY DOI).", "The groups are already chosen: change them under Settings (it needs CHANGE typed)."),
} as const;

/** The bot in a container (a server): the image is the version, so the page does not update it. */
export const CONTAINER = {
  title: t("Bot chạy trên máy chủ và tự cập nhật mỗi đêm lúc 03:00", "The bot runs on a server and updates itself every night at 03:00"),
  detail: t(
    "Cần cập nhật ngay thì Tri (hoặc người quản trị máy chủ) chạy lệnh dưới đây trên máy chủ. Dữ liệu được giữ nguyên.",
    "To update right away, Tri (or whoever runs the server) runs the command below on the server. The data is kept.",
  ),
  rollback: t("Bản mới không chạy được thì máy chủ tự quay lại bản trước.", "When a new version does not run, the server goes back to the one before by itself."),
  refused: t("Bot chạy trên máy chủ nên không cập nhật từ trang này. Xem hướng dẫn ở mục Bảo trì.", "The bot runs on a server, so it is not updated from this page. See the instructions on the Maintenance page."),
} as const;

/** "Sách" (pages/books.ts). */
export const BOOKS = {
  heading: t("Sách của trung tâm", "The centre's books"),
  intro: t("Tải sách lên một lần, Vinh đọc số trang rồi giữ luôn. Bài nào chỉ có câu trả lời thì Vinh mở đúng trang ở đây ra chấm.", "Upload a book once; Vinh reads its page numbers and keeps it. When work has only the answers, he opens the right page here to mark it."),
  notLoaded: t("Tính năng đáp án và sách chưa được nạp.", "The feature for answer keys and books is not loaded."),
  add: t("Thêm sách", "Add a book"),
  title: t("Tên sách", "Name of the book"),
  file: t("Tệp PDF (tới 300 MB)", "PDF file (up to 300 MB)"),
  classes: t("Lớp dùng sách này", "Classes that use it"),
  noClasses: t("Chưa có lớp nào.", "There is no class yet."),
  upload: t("Tải lên", "Upload"),
  kept: t("Đang giữ", "Kept"),
  none: t("Chưa có sách nào.", "No book yet."),
  waiting: t("Đang chờ đọc", "Waiting to be read"),
  reading: (n: number, all: number): T => t(`Đang đọc ${n}/${all} ảnh trang`, `Reading, ${n} of ${all} page pictures`),
  ready: (n: number, from: number, to: number): T => t(`${n} trang (${from}–${to})`, `${n} pages (${from}–${to})`),
  failed: t("Chưa giữ được", "Not kept"),
  look: t("Xem sách", "Look inside"),
  keys: (n: number): T => t(`Đáp án thầy cô đã gửi: ${n} trang`, `Teachers' answer keys: ${n} page(s)`),
  byClass: t("Lớp nào dùng sách nào", "Which class uses which book"),
  byClassNote: t("Vinh chấm bài của lớp theo sách này. Sách bài tập và sách học sinh cùng tên bộ thì tính là một.", "Vinh marks a class's work with this book. A workbook and a student's book of the same series count as one."),
  colClass: t("Lớp", "Class"),
  colBook: t("Sách", "Book"),
  noBook: t("Chưa chọn", "None"),
  keysOnly: t("Sách mới có đáp án, chưa có tệp", "Books with answer keys but no file"),
  page: (n: number): T => t(`Trang ${n}`, `Page ${n}`),
  pageNumber: t("Trang số", "Page number"),
  noPage: t("Sách không có trang này.", "The book does not have this page."),
  before: t("← Trang trước", "← Previous page"),
  after: t("Trang sau →", "Next page →"),
  back: t("Về danh sách sách", "Back to the books"),
  change: t("Sửa hoặc xóa", "Change or delete"),
  save: t("Lưu", "Save"),
  remove: t("Xóa sách", "Delete the book"),
  sure: t("Xóa hẳn sách này, muốn dùng lại phải tải lên lại", "Delete this book for good; it would have to be uploaded again"),
  saved: t("Đã lưu.", "Saved."),
  removed: t("Đã xóa sách.", "The book is deleted."),
  received: t("Đã nhận sách. Vinh bắt đầu đọc trong vòng một phút; tải lại trang này để xem đọc đến đâu.", "The book is here. Vinh starts reading it within a minute; reload this page to see how far he is."),
  needTitle: t("Chưa ghi tên sách.", "The book has no name yet."),
  notPdf: t("Tệp này không phải PDF.", "This file is not a PDF."),
  notTaken: t("Chưa nhận được sách: tính năng Đáp án đang tắt hoặc tên sách không hợp lệ.", "The book was not taken: the Answer keys feature is off, or the name is not valid."),
} as const;

/** "Sổ tay của Vinh" (pages/notebook.ts). */
export const NOTEBOOK = {
  heading: t("Sổ tay của Vinh", "Vinh's notebook"),
  intro: t("Những câu Vinh đang chờ trả lời, những gì Vinh nhớ và làm theo, và những việc cần sửa cho Vinh.", "The questions Vinh is waiting on, what he remembers and follows, and what needs fixing for him."),
  notLoaded: t("Tính năng Sổ tay chưa được nạp.", "The notebook feature is not loaded."),
  waiting: t("Đang chờ trả lời", "Waiting for an answer"),
  remembered: t("Vinh đang nhớ và làm theo", "What Vinh remembers and follows"),
  toFix: t("Cần sửa", "To fix"),
  noQuestions: t("Không có câu hỏi nào đang chờ.", "No question is waiting."),
  noMemories: t("Chưa có lời dặn hay ghi nhớ nào.", "No instruction or memory yet."),
  noNotes: t("Chưa có việc nào được ghi lại.", "Nothing is written down yet."),
  colQuestion: t("Câu hỏi", "Question"),
  colWhere: t("Hỏi ở đâu, hỏi ai", "Where, whom"),
  colWhen: t("Từ lúc", "Since"),
  queued: t("Sắp gửi", "About to go out"),
  draft: t("Bản nháp (chế độ thử, chưa ai nhận)", "Draft (trial mode, nobody received it)"),
  escalated: t("Đã báo nhóm vận hành", "The operations group was told"),
  reminded: (n: number): T => (n === 0 ? t("Chưa nhắc lại", "No reminder yet") : t(`Đã nhắc lại ${n} lần`, `${n} reminder(s)`)),
  everyClass: t("Mọi lớp", "Every class"),
  setting: t("Cài đặt đã đổi theo lời dặn", "Setting changed on request"),
  memoryKinds: {
    rule: t("Lời dặn", "Instruction"), person: t("Về một người", "About a person"), lesson: t("Lần bị sửa", "Correction"), thread: t("Tóm tắt nhóm", "Thread summary"),
  } as Record<string, T>,
  noteKinds: {
    "cannot-do": t("Chưa làm được", "Cannot do yet"), "wrong-answer": t("Trả lời sai", "Wrong answer"), "missing-data": t("Thiếu dữ liệu", "Missing data"), idea: t("Góp ý", "Idea"), problem: t("Vấn đề", "Problem"),
  } as Record<string, T>,
  statuses: { new: t("Mới", "New"), doing: t("Đang sửa", "Being fixed"), done: t("Xong", "Done") } as Record<string, T>,
  thisPage: t("Bảng điều khiển", "the dashboard"),
  saidBy: (who: string, at: string): T => t(`${who}, lúc ${at}.`, `${who}, at ${at}.`),
  until: (at: string): T => t(`Đến ${at}.`, `Until ${at}.`),
  times: (n: number): T => t(`${n} lần`, `${n} times`),
  instead: t("Vinh đã làm:", "What Vinh did:"),
  excerpt: t("Đoạn tin lúc đó", "The messages around it"),
  told: (n: number): T => t(`đã báo lại ${n} người`, `${n} told`),
  undo: t("Trả về như trước", "Undo"),
  drop: t("Bỏ", "Delete"),
  edit: t("Sửa lời", "Edit the words"),
  editSetting: t("Chỉ sửa lời ghi; giá trị cài đặt giữ nguyên. Muốn đổi giá trị thì trả về như trước rồi dặn lại, hoặc sửa ở trang Cài đặt.", "Only the words change; the setting keeps its value. To change the value, undo it and tell Vinh again, or use the Settings page."),
  save: t("Lưu", "Save"),
  status: t("Tình trạng", "Status"),
  comment: t("Ghi chú", "Note"),
  tell: t("Khi xong, để Vinh báo một lần cho người đã nhờ", "When done, let Vinh tell the people who asked, once"),
  dropped: t("Đã bỏ.", "Dropped."),
  saved: t("Đã lưu.", "Saved."),
  copy: t("Chép cho người làm phần mềm", "Copy for the developer"),
  copyNote: t("Các việc chưa xong, đã bỏ tên người, mã và đường dẫn. Đọc lướt một lượt trước khi gửi đi.", "The open entries, with names, ids and links taken out. Skim it once before sending it on."),
  copyNothing: t("Không có việc nào chưa xong.", "There is no open entry."),
  copyButton: t("Chép", "Copy"),
  back: t("Về Sổ tay", "Back to the notebook"),
};
