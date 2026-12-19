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
import { normalizeRow } from "./report";
import type { DateRange, ErVisit, SchemaMap } from "./types";
import { generateDemoVisits } from "../mock/demoData";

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
}

/** แปลง error ของ BMS ให้เป็นข้อความภาษาไทยที่ผู้ใช้เข้าใจ */
export function explainError(e: unknown): string {
  if (e instanceof BMSAuthError) return "เซสชันหมดอายุหรือไม่ถูกต้อง กรุณาเปิดรายงานใหม่จาก HOSxP เพื่อรับ BMS Session ID ใหม่";
  if (e instanceof BMSSessionError) return `ตรวจสอบเซสชันไม่ผ่าน: ${e.message}`;
  if (e instanceof BMSNetworkError) return `เชื่อมต่อเครือข่ายไม่สำเร็จ (${e.message}) — ตรวจสอบอินเทอร์เน็ตหรือ tunnel ของโรงพยาบาล`;
  if (e instanceof Error) return e.message;
  return String(e);
}

/* ----------------------------- BMS (ของจริง) ----------------------------- */

class BmsDataSource implements ErDataSource {
  private schema: SchemaMap | null = null;

  constructor(
    private client: BMSClient,
    public info: ConnectionInfo,
  ) {}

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

  async runSql(): Promise<Record<string, unknown>[]> {
    throw new Error("โหมดสาธิตไม่ได้เชื่อมฐานข้อมูล HOSxP");
  }
}

export function connectDemo(): ErDataSource {
  return new DemoDataSource();
}
