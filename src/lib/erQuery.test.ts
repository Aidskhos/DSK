import { describe, expect, it } from "vitest";
import { buildErVisitSql, columnNamesFromDescribe, SchemaError } from "./erQuery";
import type { SchemaMap } from "./types";

const set = (...c: string[]) => new Set(c);

const FULL: SchemaMap = {
  er_regist: set("vn", "er_emergency_type", "er_emergency_level_id", "er_pt_type", "er_dch_type", "enter_er_time", "triage_time", "doctor_time"),
  ovst: set("vn", "hn", "vstdate", "vsttime", "an", "pttype"),
  patient: set("hn", "fname", "lname", "sex"),
  vn_stat: set("vn", "age_y", "pdx"),
  pttype: set("pttype", "name"),
  er_emergency_type: set("er_emergency_type", "name"),
  er_emergency_level: set("er_emergency_level_id", "er_emergency_level_name"),
  er_pt_type: set("er_pt_type", "name"),
  er_dch_type: set("er_dch_type", "name"),
  icd101: set("code", "name"),
  referout: set("vn", "refer_hospcode", "rfrcs", "refer_time"),
  referin: set("vn", "refer_hospcode"),
  hospcode: set("hospcode", "name"),
  rfrcs: set("rfrcs", "name"),
};

describe("buildErVisitSql", () => {
  it("builds a full query with every join when the schema is complete", () => {
    const { sql, missing } = buildErVisitSql(FULL, 2000, 4000);
    expect(missing).toEqual([]);
    expect(sql).toContain("FROM er_regist e\nJOIN ovst o ON o.vn = e.vn");
    expect(sql).toContain("LEFT JOIN er_emergency_level el ON el.er_emergency_level_id = e.er_emergency_level_id");
    expect(sql).toContain("el.er_emergency_level_name AS triage_name");
    expect(sql).toContain("LEFT JOIN icd101 i ON i.code = v.pdx");
    expect(sql).toContain("EXISTS (SELECT 1 FROM referout r WHERE r.vn = o.vn)");
    expect(sql).toContain("(SELECT MAX(h.name) FROM referout r JOIN hospcode h ON h.hospcode = r.refer_hospcode WHERE r.vn = o.vn) AS refer_hosp_name");
    expect(sql).toContain("(SELECT MAX(rc.name) FROM referout r JOIN rfrcs rc ON rc.rfrcs = r.rfrcs WHERE r.vn = o.vn) AS refer_reason");
    expect(sql).toContain("EXISTS (SELECT 1 FROM referin ri WHERE ri.vn = o.vn) THEN 1 ELSE 0 END AS refer_in");
    expect(sql).toContain("WHERE o.vstdate BETWEEN :d1 AND :d2");
    expect(sql).toMatch(/LIMIT 2000 OFFSET 4000$/);
    // ไม่ใช้ฟังก์ชันเฉพาะ dialect
    expect(sql).not.toMatch(/DATE_FORMAT|TO_CHAR|CONCAT|\|\||IFNULL|NOW\(\)/i);
  });

  it("degrades to NULL for missing optional tables and columns", () => {
    const schema: SchemaMap = {
      er_regist: set("vn", "er_emergency_level"),
      ovst: set("vn", "hn", "vstdate"),
      er_emergency_level: set("er_emergency_level", "name"),
    };
    const { sql, missing } = buildErVisitSql(schema, 100, 0);
    expect(sql).toContain("NULL AS vsttime");
    expect(sql).toContain("NULL AS fname");
    expect(sql).toContain("NULL AS age_y");
    expect(sql).toContain("0 AS refer_out");
    // ใช้ชื่อคอลัมน์ทางเลือก er_emergency_level และ name
    expect(sql).toContain("e.er_emergency_level AS triage_level");
    expect(sql).toContain("LEFT JOIN er_emergency_level el ON el.er_emergency_level = e.er_emergency_level");
    expect(sql).toContain("el.name AS triage_name");
    expect(sql).not.toContain("JOIN patient");
    expect(missing).toEqual(expect.arrayContaining(["ovst.vsttime", "patient", "vn_stat.age_y", "referout"]));
  });

  it("throws a SchemaError when a required table is absent", () => {
    expect(() => buildErVisitSql({ ovst: FULL.ovst }, 10, 0)).toThrow(SchemaError);
    expect(() => buildErVisitSql({ er_regist: set("vn"), ovst: set("vn") }, 10, 0)).toThrow(/vstdate/);
  });

  it("sanitises limit/offset to integers", () => {
    const { sql } = buildErVisitSql(FULL, 10.7, -5);
    expect(sql).toMatch(/LIMIT 10 OFFSET 0$/);
  });
});

describe("columnNamesFromDescribe", () => {
  it("reads MariaDB DESCRIBE and PostgreSQL information_schema rows", () => {
    expect([...columnNamesFromDescribe([{ Field: "VN" }, { Field: "hn" }])]).toEqual(["vn", "hn"]);
    expect([...columnNamesFromDescribe([{ column_name: "vstdate" }])]).toEqual(["vstdate"]);
    expect(columnNamesFromDescribe([{ foo: 1 }]).size).toBe(0);
  });
});
