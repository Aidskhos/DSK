import { normDate, toMinutes } from "./report";
import type { Shift } from "./report";

/**
 * การออกปฏิบัติการ EMS (รถพยาบาลออกรับผู้ป่วย)
 *
 * HOSxP แต่ละโรงพยาบาลเก็บข้อมูล EMS ในตารางต่างกัน จึงให้เลือกตาราง/คอลัมน์ได้
 * "อัตโนมัติ" จะลองชื่อที่พบบ่อยก่อน แล้วจึงค้นหาตารางที่ชื่อมีคำว่า ems
 */

export const EMS_TABLE_CANDIDATES = [
  "ems_regist", "er_ems", "er_ems_regist", "ems", "ems_service", "ems_case",
  "ems_operation", "ems_request", "er_ems_service", "ems_order",
];

const DATE_CANDIDATES = [
  "ems_date", "service_date", "operation_date", "request_date", "call_date", "receive_date",
  "order_date", "regdate", "vstdate", "out_date", "depart_date",
  "ems_datetime", "service_datetime", "operation_datetime", "call_datetime", "request_datetime",
  "receive_datetime", "depart_datetime",
];
const TIME_CANDIDATES = [
  "ems_time", "service_time", "operation_time", "call_time", "request_time", "receive_time",
  "depart_time", "out_time", "regtime", "vsttime",
];
const TYPE_CANDIDATES = [
  "ems_type_name", "ems_type", "case_type", "operation_type", "service_type", "ems_case_type",
  "ems_level", "team_level", "level_name",
];

/** ค่า "auto" = ค้นหาเอง, "none" = ไม่ใช้, อื่น ๆ = ชื่อตาราง/คอลัมน์ */
export interface EmsConfig {
  table: string;
  date: string;
  time: string;
  type: string;
}

export const DEFAULT_EMS_CONFIG: EmsConfig = { table: "auto", date: "auto", time: "auto", type: "auto" };

const IDENT = /^[a-z_][a-z0-9_]*$/;
export const isIdent = (s: string) => IDENT.test(s);

/** ชื่อตารางที่น่าจะเป็น EMS จากรายชื่อตารางทั้งหมด (กันคำอย่าง drugitems) */
export function looksLikeEmsTable(name: string): boolean {
  return /(^|_)ems($|_)/.test(name.toLowerCase());
}

export interface EmsColumns {
  table: string;
  date: string;
  time: string | null;
  type: string | null;
}

function pickCol(cols: Set<string>, setting: string, candidates: string[]): string | null {
  if (setting === "none") return null;
  if (setting && setting !== "auto") return isIdent(setting) && cols.has(setting) ? setting : null;
  return candidates.find((c) => cols.has(c)) ?? null;
}

/** เลือกคอลัมน์ที่จะใช้ (ตรวจกับคอลัมน์ที่มีจริง — กัน SQL injection ด้วย) */
export function resolveEmsColumns(table: string, cols: Set<string>, cfg: EmsConfig): EmsColumns | null {
  if (!isIdent(table)) return null;
  const date = pickCol(cols, cfg.date === "none" ? "auto" : cfg.date, DATE_CANDIDATES);
  if (!date) return null;
  return {
    table,
    date,
    time: pickCol(cols, cfg.time, TIME_CANDIDATES),
    type: pickCol(cols, cfg.type, TYPE_CANDIDATES),
  };
}

/** ตารางที่จะลอง DESCRIBE ตามลำดับ */
export function emsTableOrder(cfg: EmsConfig, discovered: string[]): string[] {
  if (cfg.table === "none") return [];
  if (cfg.table !== "auto") return isIdent(cfg.table) ? [cfg.table] : [];
  const seen = new Set<string>();
  return [...EMS_TABLE_CANDIDATES, ...discovered.filter(looksLikeEmsTable)].filter(
    (t) => isIdent(t) && !seen.has(t) && !!seen.add(t),
  );
}

export const EMS_LIMIT = 5000;

/** SQL ดึงรายการ EMS ในช่วงวันที่ (:d1 ≤ วันที่ < :d3) — ใช้ได้กับคอลัมน์ date และ datetime */
export function buildEmsSql(c: EmsColumns): string {
  return [
    `SELECT * FROM ${c.table}`,
    `WHERE ${c.date} >= :d1 AND ${c.date} < :d3`,
    `ORDER BY ${c.date}${c.time ? `, ${c.time}` : ""}`,
    `LIMIT ${EMS_LIMIT}`,
  ].join("\n");
}

export interface EmsRun {
  date: string;
  /** นาทีนับจาก 00:00 ของวันที่ */
  minute: number | null;
  type: string | null;
  raw: Record<string, unknown>;
}

export function normalizeEms(rows: Record<string, unknown>[], c: EmsColumns): EmsRun[] {
  const out: EmsRun[] = [];
  for (const r of rows) {
    const date = normDate(r[c.date]);
    if (!date) continue;
    const t = c.time ? r[c.time] : r[c.date];
    const minute = toMinutes(t, date);
    const typeVal = c.type ? r[c.type] : null;
    out.push({ date, minute: minute !== null && minute < 1440 ? minute : null, type: typeVal == null || typeVal === "" ? null : String(typeVal), raw: r });
  }
  return out;
}

export function emsShift(run: EmsRun): Shift | null {
  if (run.minute === null) return null;
  const h = Math.floor(run.minute / 60);
  return h < 8 ? "night" : h < 16 ? "morning" : "afternoon";
}

export interface EmsResult {
  runs: EmsRun[];
  /** null = ไม่ได้ตั้งค่า/ไม่พบตาราง EMS */
  columns: EmsColumns | null;
  sql: string;
  truncated: boolean;
  /** ตารางที่น่าจะเป็น EMS ที่พบในฐานข้อมูล (สำหรับหน้าตั้งค่า) */
  candidates: string[];
}

/* ---------------- เก็บค่าในเบราว์เซอร์ ---------------- */

const KEY = "er-report.ems";

export function getEmsConfig(): EmsConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (raw && typeof raw === "object") {
      const c = { ...DEFAULT_EMS_CONFIG };
      for (const k of Object.keys(c) as (keyof EmsConfig)[]) if (typeof raw[k] === "string") c[k] = raw[k];
      return c;
    }
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_EMS_CONFIG };
}

export function setEmsConfig(c: EmsConfig): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    /* ignore */
  }
}

