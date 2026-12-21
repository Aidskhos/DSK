import {
  BMSAuthError,
  BMSClient,
  BMSNetworkError,
  BMSSessionError,
  type BMSSessionData,
} from "bms-session-client";
import {
  buildErVisitSql,
  columnNamesFromDescribe,
  DEFAULT_TIME_CONFIG,
  ER_TABLES,
  MAX_ROWS,
  PAGE_SIZE,
  type TimeConfig,
  type TimeKind,
} from "./erQuery";
import { isoLocal } from "./dateRange";
import {
  buildEmsSql,
  emsTableOrder,
  EMS_LIMIT,
  getEmsConfig,
  isIdent,
  looksLikeEmsTable,
  normalizeEms,
  resolveEmsColumns,
  type EmsResult,
} from "./ems";
import { normalizeRow } from "./report";
import { HosxpStaffStore, LocalStaffStore, type HosVars, type StaffStore } from "./staffStore";
import { HosxpNotifyStore, LocalNotifyStore, type NotifyStore } from "./notify";
import type { DateRange, ErVisit, SchemaMap } from "./types";
import { generateDemoEms, generateDemoVisits } from "../mock/demoData";

export interface ConnectionInfo {
  mode: "bms" | "demo";
  userName: string;
  hospitalCode: string;
  hospitalName: string;
  databaseType: string;
  databaseName: string;
  version: string;
  expiresInSeconds: number;
}

export interface FetchResult {
  visits: ErVisit[];
  /** true = ถึงเพดาน MAX_ROWS แล้ว ข้อมูลอาจไม่ครบ */
  truncated: boolean;
  /** คอลัมน์/ตารางที่ไม่พบในฐานข้อมูล (ถูกแทนด้วยค่าว่าง) */
  missing: string[];
  sql: string;
  /** คอลัมน์เวลาที่ใช้คำนวณระยะเวลารอคอย (null = ไม่มี) */
  timeColumns: Record<TimeKind, string | null>;
}

/* ---------- ตั้งค่าคอลัมน์เวลา (เก็บในเบราว์เซอร์) ---------- */
const TIME_CFG_KEY = "er-report.time-columns";

export function getTimeConfig(): TimeConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(TIME_CFG_KEY) ?? "null");
    if (raw && typeof raw === "object") return { ...DEFAULT_TIME_CONFIG, ...raw };
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_TIME_CONFIG };
}

export function setTimeConfig(cfg: TimeConfig): void {
  try {
    localStorage.setItem(TIME_CFG_KEY, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
}

export interface ErDataSource {
  info: ConnectionInfo;
  fetchVisits(range: DateRange, onProgress?: (loaded: number) => void): Promise<FetchResult>;
  /** ตรวจโครงสร้างตาราง (หน้า "ตรวจสอบฐานข้อมูล") */
  inspectSchema(): Promise<SchemaMap>;
  /** ทดสอบรัน SQL แบบอ่านอย่างเดียว */
  runSql(sql: string): Promise<Record<string, unknown>[]>;
  /** การออก EMS ในช่วงวันที่ (ตามตาราง/คอลัมน์ที่ตั้งค่าไว้) */
  fetchEms(range: DateRange): Promise<EmsResult>;
  /** คอลัมน์ของตารางใดก็ได้ (null = ไม่พบ) — ใช้ในหน้าตั้งค่า EMS */
  describe(table: string): Promise<Set<string> | null>;
  /** ที่เก็บอัตรากำลังเวร (sys_var ของ HOSxP หรือเบราว์เซอร์) */
  staffStore: StaffStore;
  /** ค่าตั้งการแจ้งเตือน MOPH Notify */
  notifyStore: NotifyStore;
}

/** วันถัดจาก YYYY-MM-DD (ใช้เป็นขอบบนแบบไม่รวม) */
export function nextDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return isoLocal(new Date(y, m - 1, d + 1));
}

/** เปิดอยู่ในกรอบ (iframe) ที่ไม่ใช่โดเมนเดียวกัน เช่นหน้า artifact ของ claude.ai ซึ่งบล็อก fetch ไปโดเมนอื่น */
export function inSandboxPreview(): boolean {
  try {
    if (typeof window === "undefined") return false;
    if (/claude\.ai|claudeusercontent|anthropic/i.test(window.location.hostname)) return true;
    if (window.self === window.top) return false;
    try {
      // อ่าน origin ของกรอบนอกไม่ได้ = ถูกฝังข้ามโดเมน
      return window.top!.location.origin !== window.location.origin;
    } catch {
      return true;
    }
  } catch {
    return false;
  }
}

/** แปลง error ของ BMS ให้เป็นข้อความภาษาไทยที่ผู้ใช้เข้าใจ */
export function explainError(e: unknown): string {
  if (e instanceof BMSAuthError) return "เซสชันหมดอายุหรือไม่ถูกต้อง กรุณาเปิดรายงานใหม่จาก HOSxP เพื่อรับ BMS Session ID ใหม่";
  if (e instanceof BMSSessionError) return `ตรวจสอบเซสชันไม่ผ่าน: ${e.message}`;
  if (e instanceof BMSNetworkError) {
    if (inSandboxPreview())
      return `เชื่อมต่อ HOSxP ไม่ได้ (${e.message}) — หน้านี้เปิดอยู่ในกรอบตัวอย่าง (เช่น claude.ai) ซึ่งบล็อกการเชื่อมต่อออกไปยัง hosxp.net และ tunnel ของโรงพยาบาล ใช้ได้เฉพาะโหมดสาธิต (?demo=1) — หากต้องการเชื่อมข้อมูลจริง ให้เปิดแอปที่ติดตั้งผ่าน BMS Developer Portal หรือเครื่องในโรงพยาบาลพร้อม ?bms-session-id=...`;
    return `เชื่อมต่อเครือข่ายไม่สำเร็จ (${e.message}) — ตรวจสอบว่าเครื่องนี้เปิด https://hosxp.net ได้, ไฟร์วอลล์/พร็อกซีของโรงพยาบาลไม่บล็อก, และ tunnel ของ HOSxP ยังทำงานอยู่ จากนั้นเปิดรายงานใหม่จาก HOSxP เพื่อรับ Session ID ใหม่`;
  }
  if (e instanceof Error) return e.message;
  return String(e);
}

/* ----------------------------- BMS (ของจริง) ----------------------------- */

class BmsDataSource implements ErDataSource {
  private schema: SchemaMap | null = null;
  staffStore: StaffStore;
  notifyStore: NotifyStore;

  constructor(
    private client: BMSClient,
    public info: ConnectionInfo,
  ) {
    const vars: HosVars = {
      get: (name) => client.getHosVariable(name),
      set: (name, value) => client.setHosVariable(name, value),
    };
    this.notifyStore = new HosxpNotifyStore(vars);
    this.staffStore = new HosxpStaffStore(vars);
  }

  async inspectSchema(): Promise<SchemaMap> {
    if (this.schema) return this.schema;
    const out: SchemaMap = {};
    await Promise.all(
      ER_TABLES.map(async (t) => {
        try {
          const cols = columnNamesFromDescribe(await this.client.describeTable(t));
          if (cols.size) out[t] = cols;
        } catch (e) {
          if (e instanceof BMSAuthError) throw e;
          // ไม่พบตาราง/ไม่มีสิทธิ์ → ถือว่าไม่มี
        }
      }),
    );
    this.schema = out;
    return out;
  }

  async fetchVisits(range: DateRange, onProgress?: (n: number) => void): Promise<FetchResult> {
    const schema = await this.inspectSchema();
    const params = {
      d1: { value: range.from, value_type: "date" as const },
      d2: { value: range.to, value_type: "date" as const },
    };
    const visits: ErVisit[] = [];
    let missing: string[] = [];
    let firstSql = "";
    let truncated = false;
    let timeColumns: FetchResult["timeColumns"] = { arrival: null, triage: null, doctor: null };
    const timeConfig = getTimeConfig();

    for (let offset = 0; ; offset += PAGE_SIZE) {
      const q = buildErVisitSql(schema, PAGE_SIZE, offset, timeConfig);
      if (!firstSql) {
        firstSql = q.sql;
        missing = q.missing;
        timeColumns = q.timeColumns;
      }
      const res = await this.client.executeQuery(q.sql, params);
      if (res.MessageCode < 200 || res.MessageCode >= 300) {
        throw new Error(`HOSxP ตอบกลับข้อผิดพลาด (${res.MessageCode}): ${res.Message ?? ""}`);
      }
      const rows = res.data ?? [];
      for (const r of rows) visits.push(normalizeRow(r));
      onProgress?.(visits.length);
      if (rows.length < PAGE_SIZE) break;
      if (visits.length >= MAX_ROWS) {
        truncated = true;
        break;
      }
    }
    return { visits, truncated, missing, sql: firstSql, timeColumns };
  }

  private tableCols = new Map<string, Set<string> | null>();
  private emsTables: string[] | null = null;

  async describe(table: string): Promise<Set<string> | null> {
    if (!isIdent(table)) return null;
    if (this.tableCols.has(table)) return this.tableCols.get(table)!;
    let cols: Set<string> | null = null;
    try {
      const c = columnNamesFromDescribe(await this.client.describeTable(table));
      cols = c.size ? c : null;
    } catch (e) {
      if (e instanceof BMSAuthError) throw e;
    }
    this.tableCols.set(table, cols);
    return cols;
  }

  /** รายชื่อตารางที่ชื่อมีคำว่า ems */
  private async discoverEmsTables(): Promise<string[]> {
    if (this.emsTables) return this.emsTables;
    let names: string[] = [];
    try {
      const pg = /postgres/i.test(this.info.databaseType);
      const rows = await this.runSql(
        pg
          ? "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE '%ems%'"
          : "SHOW TABLES LIKE '%ems%'",
      );
      names = rows.map((r) => String(Object.values(r)[0] ?? "").toLowerCase()).filter(looksLikeEmsTable);
    } catch (e) {
      if (e instanceof BMSAuthError) throw e;
    }
    this.emsTables = names.sort();
    return this.emsTables;
  }

  async fetchEms(range: DateRange): Promise<EmsResult> {
    const cfg = getEmsConfig();
    const candidates = cfg.table === "none" ? [] : await this.discoverEmsTables();
    for (const t of emsTableOrder(cfg, candidates)) {
      const cols = await this.describe(t);
      if (!cols) continue;
      const c = resolveEmsColumns(t, cols, cfg);
      if (!c) continue;
      const sql = buildEmsSql(c);
      const res = await this.client.executeQuery(sql, {
        d1: { value: range.from, value_type: "date" },
        d3: { value: nextDay(range.to), value_type: "date" },
      });
      if (res.MessageCode < 200 || res.MessageCode >= 300) {
        throw new Error(`ดึงข้อมูล EMS ไม่สำเร็จ (${res.MessageCode}): ${res.Message ?? ""}`);
      }
      const rows = res.data ?? [];
      return { runs: normalizeEms(rows, c), columns: c, sql, truncated: rows.length >= EMS_LIMIT, candidates };
    }
    return { runs: [], columns: null, sql: "", truncated: false, candidates };
  }

  async runSql(sql: string): Promise<Record<string, unknown>[]> {
    const res = await this.client.executeQuery(sql);
    if (res.MessageCode < 200 || res.MessageCode >= 300) {
      throw new Error(`(${res.MessageCode}) ${res.Message ?? ""}`);
    }
    return res.data ?? [];
  }
}

export async function connectBms(sessionId: string): Promise<ErDataSource> {
  const client = new BMSClient({
    appName: "ER.Report.HOSxP",
    // ใช้ค่าเริ่มต้น https://hosxp.net/phapi/PasteJSON; override ได้เฉพาะตอนพัฒนา/ทดสอบ
    ...(import.meta.env.VITE_BMS_VALIDATION_URL ? { validationUrl: import.meta.env.VITE_BMS_VALIDATION_URL } : {}),
    cacheBust: true,
    queue: { maxConcurrent: 3 },
  });
  const s: BMSSessionData = await client.validateSession(sessionId);
  let hospitalName = "";
  try {
    hospitalName = (await client.getHospitalInfo()).hospitalName;
  } catch {
    /* ไม่บังคับ */
  }
  return new BmsDataSource(client, {
    mode: "bms",
    userName: s.userName,
    hospitalCode: s.hospitalCode,
    hospitalName,
    databaseType: s.databaseType,
    databaseName: s.databaseName,
    version: s.version,
    expiresInSeconds: s.expiresInSeconds,
  });
}

/* ----------------------------- โหมดสาธิต ----------------------------- */

class DemoDataSource implements ErDataSource {
  info: ConnectionInfo = {
    mode: "demo",
    userName: "ผู้ใช้ทดลอง",
    hospitalCode: "00000",
    hospitalName: "โรงพยาบาลสาธิต (ข้อมูลจำลอง)",
    databaseType: "-",
    databaseName: "demo",
    version: "-",
    expiresInSeconds: 36000,
  };
  staffStore: StaffStore = new LocalStaffStore("เบราว์เซอร์เครื่องนี้ (โหมดสาธิต)");
  notifyStore: NotifyStore = new LocalNotifyStore("เบราว์เซอร์เครื่องนี้ (โหมดสาธิต)");

  async fetchVisits(range: DateRange): Promise<FetchResult> {
    await new Promise((r) => setTimeout(r, 250));
    return {
      visits: generateDemoVisits(range),
      truncated: false,
      missing: [],
      sql: "-- โหมดสาธิต: ไม่ได้เชื่อมฐานข้อมูลจริง",
      timeColumns: { arrival: "er_regist.enter_er_time", triage: "er_regist.triage_time", doctor: "er_regist.doctor_time" },
    };
  }

  async inspectSchema(): Promise<SchemaMap> {
    return {};
  }

  async fetchEms(range: DateRange): Promise<EmsResult> {
    await new Promise((r) => setTimeout(r, 150));
    const columns = { table: "ems_regist", date: "ems_date", time: "ems_time", type: "ems_type" };
    const rows = generateDemoEms(range);
    return { runs: normalizeEms(rows, columns), columns, sql: "-- โหมดสาธิต", truncated: false, candidates: ["ems_regist"] };
  }

  async describe(): Promise<Set<string> | null> {
    return null;
  }

  async runSql(): Promise<Record<string, unknown>[]> {
    throw new Error("โหมดสาธิตไม่ได้เชื่อมฐานข้อมูล HOSxP");
  }
}

export function connectDemo(): ErDataSource {
  return new DemoDataSource();
}
