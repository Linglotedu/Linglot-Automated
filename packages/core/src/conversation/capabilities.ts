import type { Mode } from "../commands/types.js";

/**
 * The truthful sheet Vinh reads before he says what he can do: built from the features' real modes and the live state, so
 * it can never promise more than what runs today.
 */
export type CapabilityInput = {
  features: { title: string; description?: string; mode: Mode }[];
  /** Live state in plain Vietnamese: what data has been entered, whether sending is stopped, the trial phase. */
  state: string[];
};

/** What this version cannot do at all. Keep it in step with the code: the Zalo channel refuses files. */
const CANNOT = [
  "gửi tệp PDF, Word, Excel qua Zalo (chỉ gửi được chữ và ảnh)",
  "gọi điện, nghe tin thoại, xem video, mở tệp PDF người ta gửi lúc đang trò chuyện (ảnh thì xem được)",
  "tra cứu trên mạng, vào K12 hay web LINGLOT, làm việc gì ngoài những công cụ được liệt kê",
];

const line = (f: CapabilityInput["features"][number]): string => `- ${f.title}${f.description ? `: ${f.description}` : ""}`;

export function capabilitySheet(i: CapabilityInput): string {
  const of = (...modes: Mode[]): string[] => i.features.filter((f) => modes.includes(f.mode)).map(line);
  const block = (title: string, lines: string[]): string[] => (lines.length > 0 ? [title, ...lines] : []);
  return [
    ...block("ĐANG CHẠY THẬT:", of("auto", "confirm")),
    ...block("MỚI CHỈ SOẠN NHÁP (chưa gửi cho ai, chờ quản lý bật trên Bảng điều khiển):", of("shadow")),
    ...block("ĐANG TẮT:", of("off")),
    ...block("KHÔNG LÀM ĐƯỢC:", CANNOT.map((x) => `- ${x}`)),
    ...block("TÌNH TRẠNG LÚC NÀY:", i.state.map((x) => `- ${x}`)),
  ].join("\n");
}

/** What a parent or a student is told he can do: nothing about features, modes or the centre's inside. */
export const FAMILY_SHEET = [
  "Với phụ huynh và học viên, em giúp được: tra những gì các công cụ bên dưới trả về (bài tập, lịch học, điểm đã công bố của đúng bạn trong nhóm này), gợi ý cách làm bài tiếng Anh, chuyển lời cho thầy cô.",
  "Học phí, hoàn tiền, đổi lớp, khiếu nại, chuyện riêng: người của trung tâm trả lời, không phải em.",
  "Không nhắc gì tới chuyện nội bộ của trung tâm, tính năng hay chế độ chạy.",
].join("\n");
