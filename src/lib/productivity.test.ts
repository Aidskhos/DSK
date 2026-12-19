import { describe, expect, it } from "vitest";
import { computeShift, DEFAULT_PROD_SETTINGS, productivityTable, statusOf, summarizeProductivity } from "./productivity";
import { normalizeRow } from "./report";
import type { ErVisit } from "./types";

const v = (level: string | null, time: string, date = "2026-12-01"): ErVisit =>
  ({ ...normalizeRow({ vn: Math.random().toString(), hn: "1", vstdate: date, vsttime: time }), triage_level: level });
const S = DEFAULT_PROD_SETTINGS;

describe("computeShift", () => {
  it("weights patients by triage level and divides by nursing hours", () => {
    // 1×3.2 + 2×2.5 + 4×1 + 3×0.5 + 2×0.24 + 1×0.5(unknown) = 14.68 hours
    const rows = [v("1", "09:00"), v("2", "09:00"), v("2", "09:00"), ...Array(4).fill(0).map(() => v("3", "10:00")),
      v("4", "10:00"), v("4", "10:00"), v("4", "10:00"), v("5", "11:00"), v("5", "11:00"), v(null, "12:00")];
    const r = computeShift(rows, "2026-12-01", "morning", { rn: 2, pn: 1, na: 2 }, true, S);
    expect(r.requiredHours).toBeCloseTo(14.68, 5);
    expect(r.nurses).toBe(3); // NA ไม่นับ
    expect(r.availableHours).toBe(21);
    expect(r.productivity).toBeCloseTo(69.9, 1);
    expect(r.status).toBe("low");
    expect(r.neededNurses).toBeCloseTo(2.097, 2);
  });
  it("can exclude PN and handles a shift with no nurses", () => {
    const r = computeShift([v("2", "09:00")], "2026-12-01", "morning", { rn: 1, pn: 3, na: 0 }, true, { ...S, countPn: false });
    expect(r.nurses).toBe(1);
    expect(computeShift([v("2", "09:00")], "2026-12-01", "morning", { rn: 0, pn: 0, na: 1 }, true, S).status).toBe("nostaff");
  });
});

describe("statusOf", () => {
  it("uses the configured band", () => {
    expect(statusOf(89.9, S)).toBe("low");
    expect(statusOf(90, S)).toBe("ok");
    expect(statusOf(110, S)).toBe("ok");
    expect(statusOf(110.1, S)).toBe("high");
  });
});

describe("productivityTable", () => {
  it("builds every shift of the range, newest first, using recorded or default staff", () => {
    const rows = [v("1", "01:00", "2026-12-01"), v("2", "17:00", "2026-12-02")];
    const t = productivityTable(rows, "2026-12-01", "2026-12-02", { "2026-12-02|afternoon": { rn: 1, pn: 0, na: 0 } }, S);
    expect(t.map((r) => `${r.date}|${r.shift}`)).toEqual([
      "2026-12-02|afternoon", "2026-12-02|morning", "2026-12-02|night",
      "2026-12-01|afternoon", "2026-12-01|morning", "2026-12-01|night",
    ]);
    expect(t[0]).toMatchObject({ patients: 1, recorded: true, nurses: 1 });
    expect(t[0].productivity).toBeCloseTo((2.5 * 100) / 7, 5);
    expect(t[5]).toMatchObject({ patients: 1, recorded: false, staff: S.defaults.night });
    const sum = summarizeProductivity(t);
    expect(sum.shifts).toBe(6);
    expect(sum.byShift.afternoon.patients).toBe(1);
  });
  it("skips future shifts", () => {
    const t = productivityTable([], "2026-12-01", "2026-12-01", {}, S, (_d, sh) => sh === "afternoon");
    expect(t).toHaveLength(2);
  });
});
