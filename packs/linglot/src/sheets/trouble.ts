import type { Bi } from "@linglot/core";
import type { LinglotServices } from "../services.js";
import type { SheetTrouble } from "./errors.js";

/** Why a class's file could not be read, said to a colleague, with what they can do about it: the address to share it with when that is what is missing. */
export async function troubleText(s: Pick<LinglotServices, "google">, classId: string, why: SheetTrouble): Promise<{ text: Bi; need: string }> {
  const { state, email } = await s.google.status();
  const to = email ?? "";
  if (why === "no-key" || state === "missing" || state === "unreadable") {
    return { need: "khóa Google trên Bảng điều khiển", text: { vi: `{{Me}} chưa mở được file lớp ${classId} vì máy chưa có khóa Google dùng được; anh Tri dán khóa ở Bảng điều khiển, mục Cài đặt là {{me}} đọc ngay ạ.`, en: `I cannot open the file of ${classId} yet: there is no working Google key. It is pasted on the dashboard under Settings, and I read the file right after.` } };
  }
  if (why === "no-access") {
    return { need: `chia sẻ file cho ${to} với quyền chỉnh sửa`, text: { vi: `{{Me}} chưa mở được file lớp ${classId} vì file chưa chia sẻ cho {{me}}. {{You}} chia sẻ file đó cho ${to} với quyền chỉnh sửa giúp {{me}} nhé, xong là {{me}} tự đọc.`, en: `I cannot open the file of ${classId}: it is not shared with me. Please share it with ${to} as an editor, and I will read it by myself.` } };
  }
  if (why === "not-found") {
    return { need: "đúng link file của lớp", text: { vi: `Link file lớp ${classId} {{me}} mở không ra file nào ạ. {{You}} gửi lại đúng link giúp {{me}}, và chia sẻ file cho ${to} với quyền chỉnh sửa nhé.`, en: `The link of the file of ${classId} opens nothing. Please send the right link, and share the file with ${to} as an editor.` } };
  }
  if (why === "no-tab") {
    return { need: "tab DANH SÁCH trong file", text: { vi: `File lớp ${classId} không có tab DANH SÁCH nên {{me}} chưa biết lớp có những bạn nào ạ.`, en: `The file of ${classId} has no tab DANH SÁCH, so I do not know who is in the class.` } };
  }
  return { need: "Google trả lời", text: { vi: `Google chưa trả lời nên {{me}} chưa đọc được file lớp ${classId} ạ; {{me}} tự thử lại.`, en: `Google did not answer, so I could not read the file of ${classId} yet; I will try again by myself.` } };
}
