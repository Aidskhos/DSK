import { describe, expect, it } from "vitest";
import { normalizeRow } from "./report";
import { currentShift, inShift, isCritical, isDeath, isPending, shiftHourly, shiftStatus, stepShift } from "./shift";
import type { ErVisit } from "./types";
import { generateDemoVisits } from "../mock/demoData";

const v = (o: Record<string, unknown>): ErVisit => normalizeRow({ vn: "1", hn: "1", vstdate: "2026-12-18", refer_out: 0, ...o });

describe("currentShift", () => {
  it("maps the clock to the running shift", () => {
    expect(currentShift(new Date(2026, 11, 18, 7, 59))).toEqual({ date: "2026-12-18", shift: "night" });
    expect(currentShift(new Date(2026, 11, 18, 8, 0))).toEqual({ date: "2026-12-18", shift: "morning" });
    expect(currentShift(new Date(2026, 11, 18, 16, 0))).toEqual({ date: "2026-12-18", shift: "afternoon" });
    expect(currentShift(new Date(2026, 11, 18, 23, 59))).toEqual({ date: "2026-12-18", shift: "afternoon" });
  });
});

describe("stepShift", () => {
  it("walks night → morning → afternoon and wraps across days and months", () => {
    expect(stepShift({ date: "2026-12-18", shift: "night" }, 1)).toEqual({ date: "2026-12-18", shift: "morning" });
    expect(stepShift({ date: "2026-12-31", shift: "afternoon" }, 1)).toEqual({ date: "2027-01-01", shift: "night" });
    expect(stepShift({ date: "2026-03-01", shift: "night" }, -1)).toEqual({ date: "2026-02-28", shift: "afternoon" });
    expect(stepShift({ date: "2026-12-18", shift: "afternoon" }, -1)).toEqual({ date: "2026-12-18", shift: "morning" });
  });
});

describe("shiftStatus", () => {
  const now = new Date(2026, 11, 18, 10, 0);
  it("classifies past / active / future", () => {
    expect(shiftStatus({ date: "2026-12-18", shift: "morning" }, now)).toBe("active");
    expect(shiftStatus({ date: "2026-12-18", shift: "night" }, now)).toBe("past");
    expect(shiftStatus({ date: "2026-12-17", shift: "afternoon" }, now)).toBe("past");
    expect(shiftStatus({ date: "2026-12-18", shift: "afternoon" }, now)).toBe("future");
    expect(shiftStatus({ date: "2026-12-19", shift: "night" }, now)).toBe("future");
  });
});

describe("visit predicates", () => {
  it("filters visits into a shift by date and hour", () => {
    const ref = { date: "2026-12-18", shift: "afternoon" as const };
    expect(inShift(v({ vsttime: "16:00:00" }), ref)).toBe(true);
    expect(inShift(v({ vsttime: "15:59:00" }), ref)).toBe(false);
    expect(inShift(v({ vsttime: "18:00:00", vstdate: "2026-12-17" }), ref)).toBe(false);
  });
  it("flags pending, critical and deaths", () => {
    expect(isPending(v({}))).toBe(true);
    expect(isPending(v({ dch_type: "1" }))).toBe(false);
    expect(isPending(v({ an: "690001" }))).toBe(false);
    expect(isPending(v({ refer_out: 1 }))).toBe(false);
    expect(isCritical(v({ triage_level: "2" }))).toBe(true);
    expect(isCritical(v({ triage_level: "3" }))).toBe(false);
    expect(isDeath(v({ dch_type_name: "เสียชีวิต" }))).toBe(true);
    expect(isDeath(v({ dch_type_name: "Dead on arrival" }))).toBe(true);
    expect(isDeath(v({ dch_type_name: "กลับบ้าน" }))).toBe(false);
  });
  it("buckets only the shift's own hours", () => {
    const h = shiftHourly([v({ vsttime: "08:10:00" }), v({ vsttime: "15:30:00" }), v({ vsttime: "16:00:00" })], "morning");
    expect(h).toHaveLength(8);
    expect(h[0]).toEqual({ label: "08:00", count: 1 });
    expect(h[7].count).toBe(1);
  });
});

describe("demo data", () => {
  it("never produces visits after 'now' and leaves recent ones pending", () => {
    const now = new Date(2026, 11, 18, 18, 30);
    const rows = generateDemoVisits({ from: "2026-12-18", to: "2026-12-18" }, now);
    expect(rows.every((r) => (r.vsttime ?? "") <= "18:30:00")).toBe(true);
    expect(rows.some(isPending)).toBe(true);
    expect(rows.filter((r) => r.vsttime! < "15:30:00").some(isPending)).toBe(false);
  });
});
