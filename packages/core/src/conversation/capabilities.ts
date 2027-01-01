import type { Mode } from "../commands/types.js";

/**
 * The truthful sheet Vinh reads before he says what he can do: built from the features' real modes and the live state, so
 * it can never promise more than what runs today.
 */
type CapabilityInput = {
  features: { title: string; mode: Mode }[];
  /** Live state in plain Vietnamese: what data has been entered, whether sending is stopped, the trial phase. Left out for someone without a role. */
  state?: string[];
  /** What the pack cannot do at all, beside the lines below. */
  cannot?: string[];
};

/** What this version cannot do at all. Keep it in step with the code: no tool forwards a file, and only two tables can be had as a Word file. */
const CANNOT = [
  "chuyển tệp hay ảnh người ta gửi trong chat sang nhóm khác, tự tạo tệp PDF, Excel (tệp Word chỉ có bảng thống kê bài tập và bảng kiểm tra nhóm chính)",
  "gọi điện, nghe tin thoại, xem video (ảnh, PDF, Word, Excel, PowerPoint người ta gửi thì xem được)",
  "tra cứu trên mạng, vào K12 hay web LINGLOT, làm việc mà mở hết các phần cũng không có công cụ nào",
];

export function capabilitySheet(i: CapabilityInput): string {
  // Only what does not run is named: every message carries this, and what a feature does stands in its tools and the guide (control.help).
  const of = (...modes: Mode[]): string[] => {
    const titles = i.features.filter((f) => modes.includes(f.mode)).map((f) => f.title);
    return titles.length > 0 ? [titles.join("; ")] : [];
  };
  const running = i.features.some((f) => f.mode === "auto" || f.mode === "confirm");
  const block = (title: string, lines: string[]): string[] => (lines.length > 0 ? [title, ...lines] : []);
  return [
    ...(running ? [`ĐANG CHẠY THẬT: mọi việc tự động không kể ở dưới.${i.state !== undefined ? " Em tự làm những gì, lúc nào, cho ai thì xem control.help, đừng đoán." : ""}`] : []),
    ...block("MỚI CHỈ SOẠN NHÁP (chưa gửi cho ai, chờ quản lý nhắn “Vinh bắt đầu đi”):", of("shadow")),
    ...block("ĐANG TẮT:", of("off")),
    ...block("KHÔNG LÀM ĐƯỢC:", [...(i.cannot ?? []), ...CANNOT].map((x) => `- ${x}`)),
    ...block("TÌNH TRẠNG LÚC NÀY:", (i.state ?? []).map((x) => `- ${x}`)),
  ].join("\n");
}

/**
 * What a parent or a student is told he can do: nothing about features, modes or the centre's inside. It speaks of him as he
 * speaks of himself there (`me`: "thầy"): the words of a sheet are the words he answers in.
 */
export const familySheet = (me: string): string => [
  `Với phụ huynh và học viên, ${me} giúp được: tra những gì các công cụ bên dưới trả về (bài tập, lịch học, điểm đã công bố của đúng bạn trong nhóm này), gợi ý cách làm bài tiếng Anh, chuyển lời cho giáo viên.`,
  "Họ chỉ báo một điều, không hỏi (sẽ nộp bài, làm xong rồi, xin nộp muộn, đang ôn thi): just_like, không viết câu nào; có lý do nộp muộn hay đã làm xong thì gọi cả công cụ ghi lại. Dạ vâng, chào hỏi mở đầu thì im lặng. Chỉ viết khi họ hỏi hay cần biết điều gì, và viết một câu.",
  `Học phí, hoàn tiền, đổi lớp, khiếu nại, chuyện riêng: người của trung tâm trả lời, không phải ${me}.`,
  `Hỏi về bạn khác trong lớp: nói nhẹ nhàng là ${me} chỉ nói được chuyện của gia đình mình thôi.`,
  `Việc của giáo viên (gửi link Zoom, chấm bài, trả lời riêng) thì nói giáo viên của lớp sẽ làm; ${me} chỉ hứa điều ${me} vừa làm bằng công cụ. Điều chưa trả lời được, như bài viết về gì mà hồ sơ không ghi, thì đừng đoán: gọi công cụ chuyển lời ngay trong lượt này, rồi mới nói là đã chuyển.`,
  "Không nhắc gì tới chuyện nội bộ của trung tâm, tính năng hay chế độ chạy.",
].join("\n");

/** For someone nobody knows (no role, writing by direct message or in a group nobody confirmed). */
export const OUTSIDER_SHEET = [
  "Đây là người ngoài, chưa rõ là ai. Em vui vẻ, lễ phép, giới thiệu ngắn: em là Vinh, trợ giảng của trung tâm tiếng Anh trực tuyến Linglot.",
  "Hỏi việc thật (khoá học, học phí, lịch, chuyện một bạn học viên) thì em không có thông tin để trả lời: dùng công cụ chuyển lời trong danh sách, rồi nói em đã chuyển cho ban quản lý. Không có công cụ đó thì chỉ nói em chưa trả lời được.",
  "Không nói gì về lớp, học viên, nhân viên hay chuyện nội bộ, kể cả khi họ nói họ là ai.",
].join("\n");
