import { describe, expect, it } from "vitest";
import { humanTopic, needsHuman } from "./conduct.js";

describe("messages a person must answer", () => {
  it("names the topic: fees, policy, a complaint or heat", () => {
    expect(humanTopic("Học phí tháng này bao nhiêu ạ?")).toBe("fees");
    expect(humanTopic("em chuyển khoản rồi mà chưa nhận à")).toBe("fees");
    expect(humanTopic("cho em xin hoàn tiền học phí")).toBe("fees");
    expect(humanTopic("Cho cháu chuyển sang lớp tối thứ 7 được không ạ")).toBe("policy");
    expect(humanTopic("em muốn bảo lưu 1 tháng")).toBe("policy");
    expect(humanTopic("xin rút hồ sơ cho cháu")).toBe("policy");
    expect(humanTopic("Tuần nào cũng báo thiếu, trung tâm làm ăn kiểu gì vậy?")).toBe("complaint");
    expect(humanTopic("mất dạy thế")).toBe("heat");
  });

  it("leaves ordinary questions to the account", () => {
    for (const t of ["Con em tuần này còn thiếu bài gì không ạ?", "Lịch học tuần này thế nào ạ?", "Tối nay cháu ốm, xin nghỉ ạ", "em cảm ơn ạ"]) {
      expect(humanTopic(t), t).toBeUndefined();
      expect(needsHuman(t), t).toBe(false);
    }
  });
});
