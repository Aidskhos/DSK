import { describe, expect, it } from "vitest";
import { presetRange } from "./dateRange";
import {
  countBy,
  eachDate,
  normalizeRow,
  normDate,
  normTime,
  shiftOf,
  summarize,
  thaiDate,
  toCsv,
} from "./report";
import { cleanSessionId, isLikelySessionId, sessionIdFromUrl } from "./session";
import type { ErVisit } from "./types";

const visit = (o: Partial<ErVisit>): ErVisit =>
  normalizeRow({ vn: "1", hn: "1", vstdate: "2026-12-01", vsttime: "10:00:00", refer_out: 0, ...o });

describe("normalisation", () => {
  it("normalises dates in several formats including Buddhist era", () => {
    expect(normDate("2026-12-01T00:00:00")).toBe("2026-12-01");
    expect(normDate("2026-12-01 00:00:00")).toBe("2026-12-01");
    expect(normDate("2569-12-01")).toBe("2026-12-01");
  });
  it("normalises times", () => {
    expect(normTime("8:05")).toBe("08:05:00");
    expect(normTime("1899-12-30T23:59:10")).toBe("23:59:10");
    expect(normTime("")).toBeNull();
  });
  it("coerces numbers and blanks", () => {
    const r = normalizeRow({ vn: 123, hn: " 0001 ", age_y: "45", an: "", refer_out: "1", sex: 2 });
    expect(r).toMatchObject({ vn: "123", hn: "0001", age_y: 45, an: null, refer_out: 1, sex: "2" });
  });
});

describe("shifts", () => {
  it("maps hours to Thai nursing shifts", () => {
    expect(shiftOf("07:59:59")).toBe("night");
    expect(shiftOf("08:00:00")).toBe("morning");
    expect(shiftOf("15:59:00")).toBe("morning");
    expect(shiftOf("16:00:00")).toBe("afternoon");
    expect(shiftOf("23:59:00")).toBe("afternoon");
    expect(shiftOf("00:00:00")).toBe("night");
    expect(shiftOf(null)).toBeNull();
  });
});

describe("summarize", () => {
  const rows = [
    visit({ vn: "1", hn: "A", triage_level: "1", an: "AN1", sex: "1", age_y: 70, vsttime: "02:00:00" }),
    visit({ vn: "2", hn: "A", triage_level: "3", refer_out: 1, sex: "2", age_y: 3, vstdate: "2026-12-02" }),
    visit({ vn: "3", hn: "B", triage_level: null, pdx: "J06.9", pdx_name: "URI", vsttime: "18:30:00" }),
    visit({ vn: "4", hn: "C", triage_level: "9", pdx: "J06.9", pdx_name: "URI", vstdate: "2026-11-30" }),
  ];
  const s = summarize(rows, "2026-12-01", "2026-12-03");

  it("counts KPIs", () => {
    expect(s.total).toBe(4);
    expect(s.uniquePatients).toBe(3);
    expect(s.admitted).toBe(1);
    expect(s.referred).toBe(1);
    expect(s.days).toBe(3);
  });
  it("buckets triage levels, treating unknown codes as unknown", () => {
    expect(s.triage.map((t) => t.count)).toEqual([1, 0, 1, 0, 0]);
    expect(s.triageUnknown).toBe(2);
  });
  it("fills every day of the range, ignoring out-of-range rows", () => {
    expect(s.daily).toEqual([
      { date: "2026-12-01", count: 2 },
      { date: "2026-12-02", count: 1 },
      { date: "2026-12-03", count: 0 },
    ]);
  });
  it("counts shifts, hours, age/sex and top diagnoses", () => {
    expect(s.shifts.map((x) => x.count)).toEqual([2, 1, 1]);
    expect(s.hourly[2].count).toBe(1);
    expect(s.ageSex.find((a) => a.group === "0–4")!.female).toBe(1);
    expect(s.ageSex.find((a) => a.group === "60–74")!.male).toBe(1);
    expect(s.topDiagnosis).toEqual([{ key: "J06.9", label: "J06.9 URI", count: 2 }]);
  });
});

describe("countBy", () => {
  it("folds the tail into 'อื่น ๆ'", () => {
    const rows = ["a", "a", "a", "b", "b", "c", "d"].map((k, i) => visit({ vn: String(i), pttype: k }));
    const out = countBy(rows, (r) => r.pttype, (r) => r.pttype, 3);
    expect(out.map((o) => [o.label, o.count])).toEqual([["a", 3], ["b", 2], ["อื่น ๆ", 2]]);
  });
});

describe("helpers", () => {
  it("formats Thai dates", () => {
    expect(thaiDate("2026-12-18")).toBe("18 ธ.ค. 2569");
    expect(thaiDate("2026-01-05", false)).toBe("5 ม.ค.");
  });
  it("enumerates dates across month ends", () => {
    expect(eachDate("2026-02-27", "2026-03-01")).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
  });
  it("escapes CSV and prefixes a BOM", () => {
    const csv = toCsv([visit({ fname: 'สม"ชาย', lname: "a,b" })]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"สม""ชาย","a,b"');
  });
  it("computes Thai fiscal year and last month", () => {
    const now = new Date(2026, 11, 18);
    expect(presetRange("fiscal", now)).toEqual({ from: "2026-10-01", to: "2026-12-18" });
    expect(presetRange("lastMonth", now)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(presetRange("7d", now)).toEqual({ from: "2026-12-12", to: "2026-12-18" });
  });
  it("parses BMS session ids from URLs", () => {
    const id = "B9228052-34AE-4467-A80C-747F78AC9DB4";
    expect(sessionIdFromUrl(`?bms-session-id=${id}`)).toBe(id);
    expect(sessionIdFromUrl(`?session_id={${id}}`)).toBe(id);
    expect(sessionIdFromUrl("?x=1")).toBeNull();
    expect(isLikelySessionId(`{${id}}`)).toBe(true);
    expect(isLikelySessionId("abc")).toBe(false);
    expect(cleanSessionId(` {${id}} `)).toBe(id);
  });
});
