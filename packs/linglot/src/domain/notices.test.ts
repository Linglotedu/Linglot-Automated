import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { NoticeStore, saysSick } from "./notices.js";

let t: DomainDb;
let notices: NoticeStore;
beforeEach(() => {
  t = domainDb();
  notices = new NoticeStore({ db: t.db, emit: t.emit });
});
afterEach(() => t.close());

describe("NoticeStore", () => {
  it("keeps the person's words, emits once per source message, and lists by time and student", () => {
    const at = new Date("2026-12-22T11:00:00Z");
    const a = notices.add({ kind: "absence", threadId: "g-pg-b2-2-minh", studentId: "st-minh", classId: "B2.2", senderId: "u-me-minh", text: "Tối nay cháu ốm, xin nghỉ buổi học ạ.", at, sourceMsgId: "msg-1" });
    expect(notices.add({ kind: "absence", threadId: "g-pg-b2-2-minh", text: "lặp", at, sourceMsgId: "msg-1" })).toEqual(a);
    const lead = notices.add({ kind: "lead", threadId: "dm-stranger", text: "Cho em hỏi lớp IELTS", at: new Date("2026-12-22T12:00:00Z") });
    expect(lead.studentId).toBeUndefined();
    expect(t.emitted).toEqual([
      { name: "notice.added", payload: { id: a.id, kind: "absence", threadId: "g-pg-b2-2-minh", studentId: "st-minh", classId: "B2.2" } },
      { name: "notice.added", payload: { id: lead.id, kind: "lead", threadId: "dm-stranger" } },
    ]);
    expect(notices.since(at).map((x) => x.kind)).toEqual(["absence", "lead"]);
    expect(notices.since(at, { studentId: "st-minh" })).toEqual([a]);
    expect(notices.since(new Date("2026-12-22T11:30:00Z")).map((x) => x.id)).toEqual([lead.id]);
  });
});

describe("saysSick", () => {
  it("reads illness with its accents only", () => {
    for (const x of ["Tối nay cháu ốm ạ", "Con bị sốt cao", "con nằm viện rồi ạ", "she is ill today"]) expect(saysSick(x), x).toBe(true);
    for (const x of ["Nhà cháu có việc, xin nghỉ ạ", "con ôm máy đi sửa", "still working on it"]) expect(saysSick(x), x).toBe(false);
  });
});
