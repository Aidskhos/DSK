import { describe, expect, it } from "vitest";
import { generateDemoVisits } from "../mock/demoData";
import { resolveTimeColumn, buildErVisitSql } from "./erQuery";
import { normalizeRow, toCsv, toMinutes } from "./report";
import type { ErVisit, SchemaMap } from "./types";
import { diffMinutes, minutesSince, summarizeWait, waitState } from "./waitTime";

const visit = (p: Partial<ErVisit>): ErVisit =>
  normalizeRow({ vn: "1", hn: "1", vstdate: "2026-12-01", vsttime: "10:00:00", ...p }) as ErVisit;

const at = (level: string, arrive: number, triage: number | null, doctor: number | null): ErVisit => ({
  ...visit({}),
  triage_level: level,
  arrive_min: arrive,
  triage_min: triage,
  doctor_min: doctor,
});

describe("toMinutes", () => {
  it("reads time-only values", () => {
    expect(toMinutes("08:15:00", "2026-12-01")).toBe(495);
    expect(toMinutes("8:05", "2026-12-01")).toBe(485);
  });
  it("reads datetimes relative to the visit date", () => {
    expect(toMinutes("2026-12-01 23:50:00", "2026-12-01")).toBe(1430);
    expect(toMinutes("2026-12-02T00:20:00", "2026-12-01")).toBe(1460);
    expect(toMinutes("2026-12-02", "2026-12-01")).toBe(1440);
  });
  it("uses the time part of Delphi 1899-12-30 datetimes", () => {
    expect(toMinutes("1899-12-30 07:30:00", "2026-12-01")).toBe(450);
  });
  it("returns null for empty values", () => {
    expect(toMinutes(null, "2026-12-01")).toBeNull();
    expect(toMinutes("", "2026-12-01")).toBeNull();
  });
});

describe("diffMinutes", () => {
  it("handles waits that cross midnight for time-only values", () => {
    expect(diffMinutes(1430, 20)).toBe(30);
  });
  it("rejects negative or implausible waits", () => {
    expect(diffMinutes(600, 590)).toBeNull();
    expect(diffMinutes(0, 1441 + 1440)).toBeNull();
    expect(diffMinutes(null, 10)).toBeNull();
  });
});

describe("waitState", () => {
  it("measures from triage time and compares to the level target", () => {
    expect(waitState(at("2", 600, 603, 612), null)).toEqual({ state: "met", minutes: 9, target: 10 });
    expect(waitState(at("2", 600, 603, 615), null).state).toBe("over");
    expect(waitState(at("1", 600, 601, 601), null).state).toBe("met");
    expect(waitState(at("1", 600, 601, 602), null).state).toBe("over");
  });
  it("falls back to arrival time when triage time is missing", () => {
    expect(waitState(at("3", 600, null, 640), null)).toEqual({ state: "over", minutes: 40, target: 30 });
  });
  it("tracks patients still waiting during an active shift", () => {
    expect(waitState(at("4", 600, 602, null), 650)).toEqual({ state: "waiting", minutes: 48, target: 60 });
    expect(waitState(at("4", 600, 602, null), 700).state).toBe("waiting-over");
    expect(waitState(at("4", 600, 602, null), null).state).toBe("unknown");
  });
});

describe("summarizeWait", () => {
  it("summarises per level and triage within 4 minutes", () => {
    const rows = [
      at("2", 600, 602, 608), // 6 ≤ 10
      at("2", 600, 607, 630), // 23 > 10, triage 7 > 4
      at("5", 600, 601, 700), // 99 ≤ 120
      at("3", 600, 603, null), // not measured
    ];
    const w = summarizeWait(rows);
    expect(w.measured).toBe(3);
    expect(w.met).toBe(2);
    expect(w.triage).toEqual({ measured: 4, met: 3, median: 3 });
    const l2 = w.levels.find((l) => l.level === "2")!;
    expect(l2).toMatchObject({ total: 2, measured: 2, met: 1, over: 1, max: 23 });
    expect(w.levels.find((l) => l.level === "3")).toMatchObject({ total: 1, measured: 0 });
  });
});

describe("minutesSince", () => {
  it("counts minutes from local midnight of the date", () => {
    expect(minutesSince("2026-12-01", new Date(2026, 11, 2, 0, 30))).toBe(1470);
  });
});

describe("resolveTimeColumn", () => {
  const schema: SchemaMap = {
    er_regist: new Set(["vn", "triage_time", "er_doctor_time", "my_time"]),
    ovst: new Set(["vn", "vsttime"]),
  };
  it("auto-detects common column names", () => {
    expect(resolveTimeColumn(schema, "triage")).toBe("er_regist.triage_time");
    expect(resolveTimeColumn(schema, "doctor")).toBe("er_regist.er_doctor_time");
    expect(resolveTimeColumn(schema, "arrival")).toBeNull();
  });
  it("accepts a manual column only if it exists", () => {
    expect(resolveTimeColumn(schema, "doctor", "er_regist.my_time")).toBe("er_regist.my_time");
    expect(resolveTimeColumn(schema, "doctor", "er_regist.nope")).toBeNull();
    expect(resolveTimeColumn(schema, "doctor", "none")).toBeNull();
  });
  it("refuses anything that is not a plain table.column", () => {
    expect(resolveTimeColumn(schema, "doctor", "patient.cid")).toBeNull();
    expect(resolveTimeColumn(schema, "doctor", "er_regist.my_time;drop table x")).toBeNull();
    expect(resolveTimeColumn(schema, "doctor", "er_regist.MY_TIME")).toBeNull();
  });
  it("selects the resolved columns in the SQL", () => {
    const full: SchemaMap = { ...schema, er_regist: new Set([...schema.er_regist, "enter_er_time"]), ovst: new Set(["vn", "hn", "vstdate", "vsttime"]) };
    const q = buildErVisitSql(full, 10, 0);
    expect(q.sql).toContain("e.enter_er_time AS arrive_time");
    expect(q.sql).toContain("e.triage_time AS triage_time");
    expect(q.sql).toContain("e.er_doctor_time AS doctor_time");
    expect(q.timeColumns).toEqual({ arrival: "er_regist.enter_er_time", triage: "er_regist.triage_time", doctor: "er_regist.er_doctor_time" });
  });
});

describe("demo wait data and CSV", () => {
  it("produces plausible waits", () => {
    const rows = generateDemoVisits({ from: "2026-12-01", to: "2026-12-07" }, new Date(2026, 11, 8));
    const w = summarizeWait(rows);
    expect(w.measured).toBeGreaterThan(rows.length * 0.8);
    expect(w.met / w.measured).toBeGreaterThan(0.6);
    expect(w.met).toBeLessThan(w.measured);
    expect(w.triage.met / w.triage.measured).toBeGreaterThan(0.7);
  });
  it("adds wait columns to the CSV", () => {
    const csv = toCsv([at("2", 600, 602, 620)]);
    const [head, line] = csv.slice(1).split("\r\n");
    expect(head).toContain("รอพบแพทย์(นาที)");
    expect(line.endsWith(",2,18,10,เกิน")).toBe(true);
  });
});

describe("normalizeRow across midnight", () => {
  it("rolls time-only triage after midnight into the next day", () => {
    const v = normalizeRow({ vn: "1", hn: "1", vstdate: "2026-12-01", vsttime: "23:58:00", triage_time: "00:03:00", doctor_time: "2026-12-02 00:20:00" });
    expect(v.triage_min).toBe(1443);
    expect(v.doctor_min).toBe(1460);
    expect(waitState({ ...v, triage_level: "3" }, null)).toEqual({ state: "met", minutes: 17, target: 30 });
  });
});
