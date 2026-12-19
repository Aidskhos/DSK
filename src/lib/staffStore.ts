import {
  DEFAULT_PROD_SETTINGS,
  getProdSettings,
  getStaffMap,
  LEVEL_KEYS,
  setProdSettings,
  setStaffMap,
  staffKey,
  type ProdSettings,
  type StaffCount,
  type StaffMap,
} from "./productivity";
import { eachDate, type Shift } from "./report";
import { SHIFT_ORDER } from "./shift";

/**
 * ที่เก็บอัตรากำลังเวรและค่าตั้ง Productivity
 *
 * - "hosxp": เก็บในตาราง sys_var ของ HOSxP ผ่านฟังก์ชัน get_hosvariable / set_hosvariable ของ BMS
 *   ทุกเครื่องที่เปิดรายงานจาก HOSxP เดียวกันจึงเห็นตัวเลขตรงกัน (ไม่มีข้อมูลผู้ป่วย)
 * - "local": เก็บในเบราว์เซอร์ (โหมดสาธิต หรือเมื่อใช้ sys_var ไม่ได้)
 *
 * ค่าที่เก็บสั้นเสมอ (ไม่เกิน ~40 ตัวอักษร) เพื่อให้พอกับคอลัมน์ข้อความทุกขนาด:
 *   ERRPT_STF_20261218 = "n=3,1,1;m=4,1,2;a=4,1,2"   (เฉพาะเวรที่บันทึก)
 *   ERRPT_PROD_CFG     = "1|3.2,2.5,1,0.5,0.24,0.5|7|1|90,110|3,1,1;4,1,2;4,1,2"
 */

export interface HosVars {
  get(name: string): Promise<string>;
  set(name: string, value: string): Promise<void>;
}

export const STAFF_VAR_PREFIX = "ERRPT_STF_";
export const SETTINGS_VAR = "ERRPT_PROD_CFG";

const SHIFT_CODE: Record<Shift, string> = { night: "n", morning: "m", afternoon: "a" };
const CODE_SHIFT: Record<string, Shift> = { n: "night", m: "morning", a: "afternoon" };

export const dayVar = (date: string) => STAFF_VAR_PREFIX + date.replace(/-/g, "");

const int = (s: string | undefined) => {
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 && n < 1000 ? n : null;
};
const nonneg = (s: string | undefined) => {
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && s !== "" && s !== undefined ? n : null;
};

/* ---------------- encode / decode ---------------- */

export type DayStaff = Partial<Record<Shift, StaffCount>>;

export function encodeDay(day: DayStaff): string {
  return SHIFT_ORDER.filter((sh) => day[sh])
    .map((sh) => `${SHIFT_CODE[sh]}=${day[sh]!.rn},${day[sh]!.pn},${day[sh]!.na}`)
    .join(";");
}

export function decodeDay(v: string): DayStaff {
  const out: DayStaff = {};
  for (const part of (v ?? "").split(";")) {
    const m = part.trim().match(/^([nma])=(\d+),(\d+),(\d+)$/);
    if (!m) continue;
    const [rn, pn, na] = [int(m[2]), int(m[3]), int(m[4])];
    if (rn === null || pn === null || na === null) continue;
    out[CODE_SHIFT[m[1]]] = { rn, pn, na };
  }
  return out;
}

export function encodeSettings(s: ProdSettings): string {
  const d = (x: StaffCount) => `${x.rn},${x.pn},${x.na}`;
  return [
    "1",
    LEVEL_KEYS.map((k) => s.hours[k]).join(","),
    s.hoursPerStaff,
    s.countPn ? 1 : 0,
    `${s.low},${s.high}`,
    SHIFT_ORDER.map((sh) => d(s.defaults[sh])).join(";"),
  ].join("|");
}

/** null = ไม่มีค่า หรือรูปแบบไม่ถูกต้อง */
export function decodeSettings(v: string): ProdSettings | null {
  const p = (v ?? "").split("|");
  if (p[0] !== "1" || p.length !== 6) return null;
  const hours = p[1].split(",").map(nonneg);
  const band = p[4].split(",").map(nonneg);
  const defs = p[5].split(";").map((x) => x.split(",").map(int));
  const hps = nonneg(p[2]);
  if (hours.length !== LEVEL_KEYS.length || hours.some((h) => h === null)) return null;
  if (band.length !== 2 || band.some((b) => b === null) || !hps) return null;
  if (defs.length !== 3 || defs.some((x) => x.length !== 3 || x.some((n) => n === null))) return null;
  const s: ProdSettings = {
    hours: { ...DEFAULT_PROD_SETTINGS.hours },
    hoursPerStaff: hps,
    countPn: p[3] === "1",
    low: band[0]!,
    high: band[1]!,
    defaults: { ...DEFAULT_PROD_SETTINGS.defaults },
  };
  LEVEL_KEYS.forEach((k, i) => (s.hours[k] = hours[i]!));
  SHIFT_ORDER.forEach((sh, i) => (s.defaults[sh] = { rn: defs[i][0]!, pn: defs[i][1]!, na: defs[i][2]! }));
  return s;
}

/* ---------------- store ---------------- */

export interface StaffStore {
  kind: "hosxp" | "local";
  /** คำอธิบายว่าเก็บที่ไหน (แสดงให้ผู้ใช้เห็น) */
  where: string;
  loadSettings(): Promise<ProdSettings>;
  saveSettings(s: ProdSettings): Promise<void>;
  loadStaff(from: string, to: string): Promise<StaffMap>;
  /** staff = null → ลบ (กลับไปใช้จำนวนปกติ) */
  saveShift(date: string, shift: Shift, staff: StaffCount | null): Promise<void>;
}

export class LocalStaffStore implements StaffStore {
  kind = "local" as const;
  constructor(public where = "เบราว์เซอร์เครื่องนี้") {}
  async loadSettings() {
    return getProdSettings();
  }
  async saveSettings(s: ProdSettings) {
    setProdSettings(s);
  }
  async loadStaff(from: string, to: string) {
    const all = getStaffMap();
    const out: StaffMap = {};
    for (const [k, v] of Object.entries(all)) {
      const d = k.slice(0, 10);
      if (d >= from && d <= to) out[k] = v;
    }
    return out;
  }
  async saveShift(date: string, shift: Shift, staff: StaffCount | null) {
    const m = getStaffMap();
    const k = staffKey(date, shift);
    if (staff) m[k] = staff;
    else delete m[k];
    setStaffMap(m);
  }
}

export class HosxpStaffStore implements StaffStore {
  kind = "hosxp" as const;
  where = "ฐานข้อมูล HOSxP (sys_var) — ทุกเครื่องเห็นตรงกัน";
  private cache = new Map<string, DayStaff>();

  constructor(private vars: HosVars) {}

  async loadSettings(): Promise<ProdSettings> {
    return decodeSettings(await this.vars.get(SETTINGS_VAR)) ?? DEFAULT_PROD_SETTINGS;
  }

  async saveSettings(s: ProdSettings): Promise<void> {
    const v = encodeSettings(s);
    await this.vars.set(SETTINGS_VAR, v);
    await this.verify(SETTINGS_VAR, v);
  }

  /** อ่านทีละวัน (ครั้งละไม่เกิน 4 คำขอ) */
  async loadStaff(from: string, to: string): Promise<StaffMap> {
    const dates = eachDate(from, to);
    const out: StaffMap = {};
    let i = 0;
    const worker = async () => {
      while (i < dates.length) {
        const date = dates[i++];
        const day = decodeDay(await this.vars.get(dayVar(date)));
        this.cache.set(date, day);
        for (const sh of SHIFT_ORDER) if (day[sh]) out[staffKey(date, sh)] = day[sh]!;
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, dates.length) }, worker));
    return out;
  }

  /** อ่านค่าล่าสุดของวันนั้นก่อนเขียน เพื่อไม่ทับเวรอื่นที่เครื่องอื่นเพิ่งบันทึก */
  async saveShift(date: string, shift: Shift, staff: StaffCount | null): Promise<void> {
    const name = dayVar(date);
    const day = decodeDay(await this.vars.get(name));
    if (staff) day[shift] = staff;
    else delete day[shift];
    const v = encodeDay(day);
    await this.vars.set(name, v);
    await this.verify(name, v);
    this.cache.set(date, day);
  }

  private async verify(name: string, expected: string) {
    const got = await this.vars.get(name);
    if (got !== expected) {
      throw new Error(`บันทึก ${name} แล้วอ่านกลับไม่ตรงกัน (ได้ "${got.slice(0, 40)}") — ฐานข้อมูลอาจตัดความยาวหรือไม่ยอมให้เขียน`);
    }
  }
}

/** ข้อมูลที่เคยบันทึกในเบราว์เซอร์นี้ (ใช้ย้ายขึ้นฐานข้อมูล) */
export function localStaffEntries(): StaffMap {
  return getStaffMap();
}

export function clearLocalStaff(): void {
  setStaffMap({});
}
