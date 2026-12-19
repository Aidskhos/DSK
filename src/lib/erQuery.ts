import type { SchemaMap } from "./types";

/**
 * ตารางของ HOSxP ที่ระบบรายงาน ER ใช้
 * - er_regist + ovst เป็นตารางบังคับ
 * - ตารางอื่นเป็นตัวเสริม: ถ้าไม่พบตาราง/คอลัมน์ ระบบจะใส่ NULL แทน แทนที่จะ error ทั้งรายงาน
 *   (HOSxP แต่ละโรงพยาบาล/แต่ละเวอร์ชันโครงสร้างอาจต่างกันเล็กน้อย)
 */
export const ER_TABLES = [
  "er_regist",
  "ovst",
  "patient",
  "vn_stat",
  "pttype",
  "er_emergency_type",
  "er_emergency_level",
  "er_pt_type",
  "er_dch_type",
  "icd101",
  "referout",
  "referin",
  "hospcode",
  "rfrcs",
] as const;

export const REQUIRED_TABLES = ["er_regist", "ovst"] as const;

/** ขนาดหน้าเวลาดึงข้อมูลเป็นชุด ๆ และจำนวนแถวสูงสุดที่ดึงต่อการค้นหา */
export const PAGE_SIZE = 2000;
export const MAX_ROWS = 30000;

/** รายชื่อคอลัมน์จากผล DESCRIBE (MariaDB) หรือ information_schema (PostgreSQL) */
export function columnNamesFromDescribe(rows: Record<string, unknown>[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    const name = r.Field ?? r.field ?? r.column_name ?? r.COLUMN_NAME;
    if (typeof name === "string" && name) out.add(name.toLowerCase());
  }
  return out;
}

function has(schema: SchemaMap, table: string, ...cols: string[]): boolean {
  const t = schema[table];
  return !!t && cols.every((c) => t.has(c));
}

function firstCol(schema: SchemaMap, table: string, candidates: string[]): string | null {
  const t = schema[table];
  if (!t) return null;
  return candidates.find((c) => t.has(c)) ?? null;
}

/* ---------------- คอลัมน์เวลา (ระยะเวลารอคอย) ---------------- */

export type TimeKind = "arrival" | "triage" | "doctor";

export const TIME_KIND_LABEL: Record<TimeKind, string> = {
  arrival: "เวลามาถึง ER",
  triage: "เวลาคัดกรอง (ประเมินแรกรับ)",
  doctor: "เวลาพบแพทย์",
};

/** ตารางที่เลือกคอลัมน์เวลาได้ และ alias ใน SQL */
export const TIME_TABLES = { er_regist: "e", ovst: "o" } as const;
type TimeTable = keyof typeof TIME_TABLES;

/** ชื่อคอลัมน์ที่พบบ่อยใน HOSxP แต่ละรุ่น — ใช้เมื่อเลือก "อัตโนมัติ" */
export const TIME_CANDIDATES: Record<TimeKind, [TimeTable, string][]> = {
  arrival: [
    ["er_regist", "enter_er_time"], ["er_regist", "er_enter_time"], ["er_regist", "arrive_time"], ["er_regist", "arrival_time"],
  ],
  triage: [
    ["er_regist", "triage_time"], ["er_regist", "er_triage_time"], ["er_regist", "triage_datetime"],
    ["er_regist", "screen_time"], ["er_regist", "er_screen_time"],
  ],
  doctor: [
    ["er_regist", "doctor_time"], ["er_regist", "er_doctor_time"], ["er_regist", "doctor_datetime"],
    ["er_regist", "dr_time"], ["er_regist", "er_dr_time"], ["er_regist", "doctor_see_time"],
    ["er_regist", "see_doctor_time"], ["er_regist", "md_time"],
  ],
};

/** "auto" | "none" | "<table>.<column>" */
export type TimeSetting = string;
export type TimeConfig = Record<TimeKind, TimeSetting>;
export const DEFAULT_TIME_CONFIG: TimeConfig = { arrival: "auto", triage: "auto", doctor: "auto" };

const IDENT = /^[a-z_][a-z0-9_]*$/;

/** หาคอลัมน์เวลาที่จะใช้จริง (ตรวจกับโครงสร้างตารางที่พบ — กัน SQL injection ด้วย) */
export function resolveTimeColumn(schema: SchemaMap, kind: TimeKind, setting: TimeSetting = "auto"): string | null {
  if (setting === "none") return null;
  if (setting && setting !== "auto") {
    const [table, column] = setting.split(".");
    if (table in TIME_TABLES && IDENT.test(column ?? "") && has(schema, table, column)) return `${table}.${column}`;
    return null;
  }
  const hit = TIME_CANDIDATES[kind].find(([t, c]) => has(schema, t, c));
  return hit ? `${hit[0]}.${hit[1]}` : null;
}

export interface BuiltQuery {
  sql: string;
  /** ข้อความแจ้งว่าคอลัมน์/ตารางใดไม่พบและถูกแทนด้วย NULL */
  missing: string[];
  /** คอลัมน์เวลาที่ใช้จริง (null = ไม่มีข้อมูล) */
  timeColumns: Record<TimeKind, string | null>;
}

export class SchemaError extends Error {}

/** ชื่อคอลัมน์รหัสโรงพยาบาลใน referout / referin */
const REFER_HOSP_COLS = ["refer_hospcode", "hospcode", "refer_hcode", "rfrhosp"];

/**
 * สร้าง SQL ระดับ visit ของผู้ป่วย ER ในช่วงวันที่ (:d1 – :d2)
 * ใช้ได้ทั้ง MariaDB/MySQL และ PostgreSQL (ใช้เฉพาะ SQL มาตรฐาน)
 */
export function buildErVisitSql(
  schema: SchemaMap,
  limit: number,
  offset: number,
  timeConfig: TimeConfig = DEFAULT_TIME_CONFIG,
): BuiltQuery {
  for (const t of REQUIRED_TABLES) {
    if (!schema[t]) throw new SchemaError(`ไม่พบตาราง ${t} ในฐานข้อมูล HOSxP`);
  }
  if (!has(schema, "er_regist", "vn")) throw new SchemaError("ตาราง er_regist ไม่มีคอลัมน์ vn");
  if (!has(schema, "ovst", "vn", "hn", "vstdate"))
    throw new SchemaError("ตาราง ovst ต้องมีคอลัมน์ vn, hn, vstdate");

  const missing: string[] = [];
  const joins: string[] = [];
  const select: string[] = [];

  const pick = (expr: string | null, alias: string, why: string) => {
    if (expr) select.push(`${expr} AS ${alias}`);
    else {
      select.push(`NULL AS ${alias}`);
      missing.push(why);
    }
  };
  const col = (table: string, a: string, c: string) => (has(schema, table, c) ? `${a}.${c}` : null);

  select.push("o.vn AS vn", "o.hn AS hn", "o.vstdate AS vstdate");
  pick(col("ovst", "o", "vsttime"), "vsttime", "ovst.vsttime");
  pick(col("ovst", "o", "an"), "an", "ovst.an");
  pick(col("ovst", "o", "pttype"), "pttype", "ovst.pttype");

  // ผู้ป่วย
  if (has(schema, "patient", "hn")) {
    joins.push("LEFT JOIN patient p ON p.hn = o.hn");
    pick(col("patient", "p", "fname"), "fname", "patient.fname");
    pick(col("patient", "p", "lname"), "lname", "patient.lname");
    pick(col("patient", "p", "sex"), "sex", "patient.sex");
  } else {
    pick(null, "fname", "patient");
    pick(null, "lname", "patient");
    pick(null, "sex", "patient");
  }

  // อายุและการวินิจฉัยหลัก
  const vnStat = has(schema, "vn_stat", "vn");
  if (vnStat) joins.push("LEFT JOIN vn_stat v ON v.vn = o.vn");
  pick(vnStat ? col("vn_stat", "v", "age_y") : null, "age_y", "vn_stat.age_y");
  const pdx = vnStat ? col("vn_stat", "v", "pdx") : null;
  pick(pdx, "pdx", "vn_stat.pdx");
  if (pdx && has(schema, "icd101", "code", "name")) {
    joins.push("LEFT JOIN icd101 i ON i.code = v.pdx");
    select.push("i.name AS pdx_name");
  } else pick(null, "pdx_name", "icd101.name");

  // สิทธิการรักษา
  if (has(schema, "ovst", "pttype") && has(schema, "pttype", "pttype", "name")) {
    joins.push("LEFT JOIN pttype pt ON pt.pttype = o.pttype");
    select.push("pt.name AS pttype_name");
  } else pick(null, "pttype_name", "pttype.name");

  // lookup ของ ER: (คอลัมน์ใน er_regist, ตาราง lookup, alias, ชื่อ field ผลลัพธ์)
  const lookup = (
    erCols: string[],
    table: string,
    alias: string,
    codeAlias: string | null,
    nameAlias: string,
  ) => {
    const erCol = firstCol(schema, "er_regist", erCols);
    if (codeAlias) pick(erCol ? `e.${erCol}` : null, codeAlias, `er_regist.${erCols[0]}`);
    const keyCol = erCol ? firstCol(schema, table, [erCol, ...erCols]) : null;
    const nameCol = firstCol(schema, table, ["name", `${table}_name`, `${erCols[0]}_name`]);
    if (erCol && keyCol && nameCol) {
      joins.push(`LEFT JOIN ${table} ${alias} ON ${alias}.${keyCol} = e.${erCol}`);
      select.push(`${alias}.${nameCol} AS ${nameAlias}`);
    } else pick(null, nameAlias, `${table}.name`);
  };
  lookup(["er_emergency_type"], "er_emergency_type", "et", "emergency_type", "emergency_type_name");
  lookup(
    ["er_emergency_level_id", "er_emergency_level"],
    "er_emergency_level",
    "el",
    "triage_level",
    "triage_name",
  );
  lookup(["er_pt_type"], "er_pt_type", "ept", null, "er_pt_type_name");
  lookup(["er_dch_type"], "er_dch_type", "dt", "dch_type", "dch_type_name");

  // เวลามาถึง / คัดกรอง / พบแพทย์ (ระยะเวลารอคอย)
  const timeColumns = {} as Record<TimeKind, string | null>;
  for (const kind of ["arrival", "triage", "doctor"] as TimeKind[]) {
    const ref = resolveTimeColumn(schema, kind, timeConfig[kind]);
    timeColumns[kind] = ref;
    const alias = { arrival: "arrive_time", triage: "triage_time", doctor: "doctor_time" }[kind];
    if (ref) {
      const [t, c] = ref.split(".") as [TimeTable, string];
      select.push(`${TIME_TABLES[t]}.${c} AS ${alias}`);
    } else {
      select.push(`NULL AS ${alias}`);
      // เวลามาถึงใช้ ovst.vsttime แทนได้ จึงไม่นับว่าขาด
      if (kind !== "arrival") missing.push(TIME_KIND_LABEL[kind]);
    }
  }

  // ส่งต่อ (refer out) — ใช้ sub-query ราย vn เพื่อไม่ให้แถวซ้ำเมื่อ 1 visit มีหลายใบส่งต่อ
  const hospName = has(schema, "hospcode", "hospcode", "name");
  if (has(schema, "referout", "vn")) {
    select.push("CASE WHEN EXISTS (SELECT 1 FROM referout r WHERE r.vn = o.vn) THEN 1 ELSE 0 END AS refer_out");
    const hc = firstCol(schema, "referout", REFER_HOSP_COLS);
    pick(hc ? `(SELECT MAX(r.${hc}) FROM referout r WHERE r.vn = o.vn)` : null, "refer_hospcode", "referout.refer_hospcode");
    pick(
      hc && hospName ? `(SELECT MAX(h.name) FROM referout r JOIN hospcode h ON h.hospcode = r.${hc} WHERE r.vn = o.vn)` : null,
      "refer_hosp_name",
      "ชื่อโรงพยาบาลปลายทาง (hospcode)",
    );
    const rc = firstCol(schema, "referout", ["rfrcs", "refer_cause", "rfrcs_id"]);
    const rcName = rc ? firstCol(schema, "rfrcs", ["name", "rfrcs_name"]) : null;
    const rcKey = rc ? firstCol(schema, "rfrcs", ["rfrcs", rc]) : null;
    pick(
      rc && rcName && rcKey
        ? `(SELECT MAX(rc.${rcName}) FROM referout r JOIN rfrcs rc ON rc.${rcKey} = r.${rc} WHERE r.vn = o.vn)`
        : null,
      "refer_reason",
      "เหตุผลการส่งต่อ (referout.rfrcs)",
    );
    const rt = firstCol(schema, "referout", ["refer_time", "rtime"]);
    pick(rt ? `(SELECT MAX(r.${rt}) FROM referout r WHERE r.vn = o.vn)` : null, "refer_time", "referout.refer_time");
  } else {
    select.push("0 AS refer_out", "NULL AS refer_hospcode", "NULL AS refer_hosp_name", "NULL AS refer_reason", "NULL AS refer_time");
    missing.push("referout");
  }

  // รับส่งต่อ (refer in)
  if (has(schema, "referin", "vn")) {
    select.push("CASE WHEN EXISTS (SELECT 1 FROM referin ri WHERE ri.vn = o.vn) THEN 1 ELSE 0 END AS refer_in");
    const hc = firstCol(schema, "referin", REFER_HOSP_COLS);
    pick(
      hc && hospName ? `(SELECT MAX(h.name) FROM referin ri JOIN hospcode h ON h.hospcode = ri.${hc} WHERE ri.vn = o.vn)` : null,
      "referin_hosp_name",
      "ชื่อโรงพยาบาลต้นทาง (referin)",
    );
  } else {
    select.push("0 AS refer_in", "NULL AS referin_hosp_name");
    missing.push("referin");
  }

  const lim = Math.max(1, Math.floor(limit));
  const off = Math.max(0, Math.floor(offset));
  const sql = [
    `SELECT ${select.join(",\n       ")}`,
    "FROM er_regist e",
    "JOIN ovst o ON o.vn = e.vn",
    ...joins,
    "WHERE o.vstdate BETWEEN :d1 AND :d2",
    "ORDER BY o.vn",
    `LIMIT ${lim} OFFSET ${off}`,
  ].join("\n");

  return { sql, missing, timeColumns };
}
