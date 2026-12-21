import { describe, expect, it } from "vitest";
import { buildEmsSql, emsShift, emsTableOrder, looksLikeEmsTable, normalizeEms, resolveEmsColumns, DEFAULT_EMS_CONFIG } from "./ems";
import { generateDemoEms } from "../mock/demoData";

const cols = new Set(["id", "ems_date", "ems_time", "ems_type", "call_datetime", "note"]);

describe("ems", () => {
  it("recognises EMS table names but not words containing 'ems'", () => {
    expect(looksLikeEmsTable("ems_regist")).toBe(true);
    expect(looksLikeEmsTable("hos_ems_log")).toBe(true);
    expect(looksLikeEmsTable("drugitems")).toBe(false);
    expect(looksLikeEmsTable("systems")).toBe(false);
  });
  it("orders tables: known names first, then discovered; respects manual and none", () => {
    const order = emsTableOrder(DEFAULT_EMS_CONFIG, ["hos_ems_log", "drugitems", "ems_regist"]);
    expect(order[0]).toBe("ems_regist");
    expect(order).toContain("hos_ems_log");
    expect(order).not.toContain("drugitems");
    expect(order.filter((t) => t === "ems_regist")).toHaveLength(1);
    expect(emsTableOrder({ ...DEFAULT_EMS_CONFIG, table: "my_ems" }, [])).toEqual(["my_ems"]);
    expect(emsTableOrder({ ...DEFAULT_EMS_CONFIG, table: "x; drop table y" }, [])).toEqual([]);
    expect(emsTableOrder({ ...DEFAULT_EMS_CONFIG, table: "none" }, ["ems_regist"])).toEqual([]);
  });
  it("resolves columns automatically or manually, validating names", () => {
    expect(resolveEmsColumns("ems_regist", cols, DEFAULT_EMS_CONFIG)).toEqual({ table: "ems_regist", date: "ems_date", time: "ems_time", type: "ems_type" });
    expect(resolveEmsColumns("ems_regist", cols, { table: "auto", date: "call_datetime", time: "none", type: "note" }))
      .toEqual({ table: "ems_regist", date: "call_datetime", time: null, type: "note" });
    expect(resolveEmsColumns("ems_regist", cols, { ...DEFAULT_EMS_CONFIG, date: "nope" })).toBeNull();
    expect(resolveEmsColumns("ems_regist", new Set(["id"]), DEFAULT_EMS_CONFIG)).toBeNull();
  });
  it("builds a half-open date range query that works for date and datetime", () => {
    const sql = buildEmsSql({ table: "ems_regist", date: "call_datetime", time: null, type: null });
    expect(sql).toContain("WHERE call_datetime >= :d1 AND call_datetime < :d3");
    expect(sql).toContain("ORDER BY call_datetime\n");
  });
  it("normalises runs from a datetime-only column and assigns shifts", () => {
    const c = { table: "t", date: "call_datetime", time: null, type: null };
    const runs = normalizeEms([{ call_datetime: "2026-12-01 17:20:00" }, { call_datetime: "2026-12-01" }, { call_datetime: null }], c);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ date: "2026-12-01", minute: 1040 });
    expect(emsShift(runs[0])).toBe("afternoon");
    expect(emsShift(runs[1])).toBe("night");
  });
  it("demo EMS data covers every shift and stops at now", () => {
    const rows = generateDemoEms({ from: "2026-12-01", to: "2026-12-07" }, new Date(2026, 11, 7, 12, 0));
    const runs = normalizeEms(rows, { table: "ems_regist", date: "ems_date", time: "ems_time", type: "ems_type" });
    expect(runs.length).toBeGreaterThan(25);
    expect(new Set(runs.map(emsShift))).toEqual(new Set(["night", "morning", "afternoon"]));
    expect(runs.every((r) => r.date < "2026-12-07" || r.minute! <= 720)).toBe(true);
  });
});
