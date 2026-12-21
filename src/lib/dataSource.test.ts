import { afterEach, describe, expect, it, vi } from "vitest";
import { BMSNetworkError } from "bms-session-client";
import { explainError, inSandboxPreview } from "./dataSource";

const err = () => new BMSNetworkError("Failed to validate session: Failed to fetch", new TypeError("Failed to fetch"));

describe("explainError — เครือข่าย", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("นอกเบราว์เซอร์: แนะนำตรวจ hosxp.net / ไฟร์วอลล์ / tunnel", () => {
    expect(inSandboxPreview()).toBe(false);
    const m = explainError(err());
    expect(m).toContain("Failed to fetch");
    expect(m).toContain("https://hosxp.net");
    expect(m).not.toContain("กรอบตัวอย่าง");
  });

  it("เปิดในกรอบ claude.ai: บอกว่าใช้ได้เฉพาะโหมดสาธิต", () => {
    const self = {};
    vi.stubGlobal("window", { self, top: {}, location: { hostname: "abc.claudeusercontent.com", origin: "https://abc.claudeusercontent.com" } });
    expect(inSandboxPreview()).toBe(true);
    expect(explainError(err())).toContain("?demo=1");
  });

  it("ฝังข้ามโดเมน (อ่าน top ไม่ได้) นับเป็นกรอบตัวอย่าง", () => {
    const top = { get location(): Location { throw new Error("cross-origin"); } };
    vi.stubGlobal("window", { self: {}, top, location: { hostname: "ward.example", origin: "https://ward.example" } });
    expect(inSandboxPreview()).toBe(true);
  });

  it("เปิดเต็มหน้าบนโดเมนปกติ: ไม่ใช่กรอบตัวอย่าง", () => {
    const w: Record<string, unknown> = { location: { hostname: "er.hosp.example", origin: "https://er.hosp.example" } };
    w.self = w;
    w.top = w;
    vi.stubGlobal("window", w);
    expect(inSandboxPreview()).toBe(false);
  });
});
