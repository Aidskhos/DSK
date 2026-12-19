import { describe, expect, it } from "vitest";
import { DEFAULT_PROD_SETTINGS } from "./productivity";
import { dayVar, decodeDay, decodeSettings, encodeDay, encodeSettings, HosxpStaffStore, SETTINGS_VAR, type HosVars } from "./staffStore";

function fakeVars(opts: { maxLen?: number; denySet?: boolean } = {}) {
  const m = new Map<string, string>();
  let calls = 0;
  const vars: HosVars = {
    async get(n) { calls++; return m.get(n) ?? ""; },
    async set(n, v) {
      calls++;
      if (opts.denySet) throw new Error("permission denied");
      m.set(n, opts.maxLen ? v.slice(0, opts.maxLen) : v);
    },
  };
  return { vars, m, calls: () => calls };
}

describe("encode/decode", () => {
  it("round-trips a day and ignores junk", () => {
    const day = { night: { rn: 3, pn: 1, na: 0 }, afternoon: { rn: 12, pn: 0, na: 2 } };
    const v = encodeDay(day);
    expect(v).toBe("n=3,1,0;a=12,0,2");
    expect(decodeDay(v)).toEqual(day);
    expect(decodeDay("")).toEqual({});
    expect(decodeDay("x=1;m=1,2;m=-1,1,1;m=2,2,2")).toEqual({ morning: { rn: 2, pn: 2, na: 2 } });
  });
  it("round-trips settings in a short value", () => {
    const s = { ...DEFAULT_PROD_SETTINGS, countPn: false, low: 85, high: 115, hoursPerStaff: 7.5 };
    const v = encodeSettings(s);
    expect(v.length).toBeLessThan(80);
    expect(decodeSettings(v)).toEqual(s);
    expect(decodeSettings("")).toBeNull();
    expect(decodeSettings("1|a|b|c|d|e")).toBeNull();
  });
});

describe("HosxpStaffStore", () => {
  it("saves one shift without overwriting other shifts of the same day", async () => {
    const f = fakeVars();
    const a = new HosxpStaffStore(f.vars);
    const b = new HosxpStaffStore(f.vars); // another computer
    await a.saveShift("2026-12-18", "morning", { rn: 4, pn: 1, na: 2 });
    await b.saveShift("2026-12-18", "night", { rn: 3, pn: 1, na: 1 });
    expect(f.m.get(dayVar("2026-12-18"))).toBe("n=3,1,1;m=4,1,2");
    expect(await a.loadStaff("2026-12-17", "2026-12-18")).toEqual({
      "2026-12-18|night": { rn: 3, pn: 1, na: 1 },
      "2026-12-18|morning": { rn: 4, pn: 1, na: 2 },
    });
    await a.saveShift("2026-12-18", "night", null);
    expect(f.m.get(dayVar("2026-12-18"))).toBe("m=4,1,2");
  });
  it("stores settings and falls back to defaults when missing", async () => {
    const f = fakeVars();
    const st = new HosxpStaffStore(f.vars);
    expect(await st.loadSettings()).toEqual(DEFAULT_PROD_SETTINGS);
    await st.saveSettings({ ...DEFAULT_PROD_SETTINGS, low: 80 });
    expect(f.m.has(SETTINGS_VAR)).toBe(true);
    expect((await st.loadSettings()).low).toBe(80);
  });
  it("reports when the value is truncated or writing is refused", async () => {
    await expect(new HosxpStaffStore(fakeVars({ maxLen: 10 }).vars).saveSettings(DEFAULT_PROD_SETTINGS)).rejects.toThrow(/ไม่ตรงกัน/);
    await expect(new HosxpStaffStore(fakeVars({ denySet: true }).vars).saveShift("2026-12-18", "night", { rn: 1, pn: 0, na: 0 })).rejects.toThrow(/permission/);
  });
  it("reads a month with one request per day", async () => {
    const f = fakeVars();
    await new HosxpStaffStore(f.vars).loadStaff("2026-12-01", "2026-12-31");
    expect(f.calls()).toBe(31);
  });
});
