import { describe, expect, it } from "vitest";
import { MediaError, type AttachmentRef } from "../channel/channel.js";
import { cameByLink, downloadFile, fileBehind, linksIn, scansOn } from "./links.js";

const ID = "made-up-file-id-made-up-file-id";

describe("links to a file", () => {
  it("knows where the file behind a link is downloaded from, and which links lead to none", () => {
    expect(
      [
        `https://drive.google.com/file/d/${ID}/view?usp=sharing`, `https://drive.google.com/open?usp=drive_link&id=${ID}`, `https://docs.google.com/document/d/${ID}/edit`,
        `https://docs.google.com/presentation/d/${ID}/edit#slide=id.p1`, "https://www.dropbox.com/scl/fi/made-up/bai.pdf?rlkey=x&dl=0", "https://link.camscanner.com/sl/made-up",
      ].map(fileBehind),
    ).toEqual([
      `https://drive.google.com/uc?export=download&id=${ID}`, `https://drive.google.com/uc?export=download&id=${ID}`, `https://docs.google.com/document/d/${ID}/export?format=pdf`,
      `https://docs.google.com/presentation/d/${ID}/export/pdf`, "https://www.dropbox.com/scl/fi/made-up/bai.pdf?rlkey=x&dl=1", "https://link.camscanner.com/sl/made-up",
    ]);
    for (const url of [`https://drive.google.com/drive/folders/${ID}`, `https://docs.google.com/spreadsheets/d/${ID}/edit`, "https://photos.app.goo.gl/made-up", "https://example.test/drive.google.com/bai.pdf"]) expect(fileBehind(url), url).toBeUndefined();
  });

  it("lists each link of a message once, from its card and its words: a file when he can open it", () => {
    const scan = "https://link.camscanner.com/sl/made-up";
    const got = linksIn({ msgId: "m1", text: `Bài của con ạ: ${scan}, và https://photos.app.goo.gl/made-up.`, attachments: [{ kind: "photo", refId: "p1" }, { kind: "link", refId: "m1", url: scan, name: "Bài 1" }] });
    expect(got).toEqual([{ kind: "file", refId: "link:m1:1", url: scan, name: "Bài 1" }, { kind: "link", refId: "link:m1:2", url: "https://photos.app.goo.gl/made-up" }]);
    expect([...got, { kind: "photo" as const, refId: "p1" }].map(cameByLink)).toEqual([true, true, false]);
  });

  it("finds each scanned page once on a scanner app's page, in order, and none of the small previews", () => {
    const at = (page: string, more = "") => `https:\\u002F\\u002Fd1.intsig.net\\u002Fsync\\u002Fdownload_device_resize_jpg_v2?device_id=d&file_name=${page}.jpg${more}&sid=s`;
    const html = `<link rel="preload" href="https://d1.intsig.net/sync/download_device_resize_jpg_v2?device_id=d&amp;file_name=one.jpg&amp;sid=s"><script>["${at("one", "\\u0026pixel=500")}","${at("one")}","${at("two")}","https://static.camscanner.com/logo.jpg"]</script>`;
    const page = (n: string) => `https://d1.intsig.net/sync/download_device_resize_jpg_v2?device_id=d&file_name=${n}.jpg&sid=s`;
    expect(scansOn(html)).toEqual([page("one"), page("two")]);
    expect(scansOn("<html>Đăng nhập</html>")).toEqual([]);
  });

  it("downloads a document from its own address and a scan page by page, and nothing of a book or of what is not shared", async () => {
    const page = (n: number) => `https://d1.intsig.net/sync/download_device_resize_jpg_v2?file_name=p${n}.jpg&sid=s`;
    const asked: string[] = [];
    const download = (ref: AttachmentRef, max: number) => {
      const url = ref.url ?? "";
      asked.push(url);
      const pages = Number(/\/sl\/(\d+)-pages/u.exec(url)?.[1] ?? 0);
      if (url.includes("intsig.net")) return max < 4 ? Promise.reject(new MediaError("too-large", "x")) : Promise.resolve({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 1]), mime: "image/jpeg" });
      if (url.startsWith("https://docs.google.com/")) return Promise.resolve({ bytes: new Uint8Array([1]), mime: "application/pdf" });
      return Promise.resolve({ bytes: new TextEncoder().encode(pages > 0 ? JSON.stringify(Array.from({ length: pages }, (_, i) => page(i + 1))) : "Đăng nhập để tiếp tục"), mime: "text/html; charset=utf-8" });
    };
    const open = (url: string, max = 1000) => { asked.length = 0; return downloadFile({ kind: "file", refId: "link:m1:1", url }, max, download); };
    expect((await open(`https://docs.google.com/document/d/${ID}/edit`)).mime).toBe("application/pdf");
    expect(asked).toEqual([`https://docs.google.com/document/d/${ID}/export?format=pdf`]);
    const zip = await open("https://link.camscanner.com/sl/6-pages");
    expect([zip.mime, new Set(Buffer.from(zip.bytes).toString("latin1").match(/\d\.jpg/gu)).size]).toEqual(["application/zip", 6]);
    expect((await open("https://link.camscanner.com/sl/1-pages")).mime).toBe("image/jpeg");
    await expect(open("https://link.camscanner.com/sl/6-pages", 20)).rejects.toMatchObject({ reason: "too-large" });
    await expect(open("https://link.camscanner.com/sl/41-pages")).rejects.toMatchObject({ reason: "too-large" });
    expect(asked).toHaveLength(1);
    for (const url of ["https://link.camscanner.com/sl/gone", `https://drive.google.com/file/d/${ID}/view`]) await expect(open(url), url).rejects.toMatchObject({ reason: "unsupported" });
    // What Zalo itself carries is asked for as it came.
    await downloadFile({ kind: "file", refId: "f1", url: "https://docs.google.com/x" }, 1000, download);
    expect(asked.at(-1)).toBe("https://docs.google.com/x");
  });
});
