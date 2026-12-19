import { shiftOf, type Shift, TRIAGE_LEVELS } from "./report";
import { SHIFT_ORDER } from "./shift";
import type { ErVisit } from "./types";
import { eachDate } from "./report";

/**
 * อัตรากำลังและ Productivity ของพยาบาลห้องฉุกเฉินรายเวร
 *
 * Productivity (%) = ชั่วโมงการพยาบาลที่ผู้ป่วยต้องการ × 100 / (จำนวนพยาบาล × ชั่วโมงทำงานต่อคนต่อเวร)
 * ชั่วโมงการพยาบาลที่ต้องการ = Σ (จำนวนผู้ป่วยระดับ i × ชั่วโมงการพยาบาลต่อราย ของระดับ i)
 *
 * ค่าชั่วโมงต่อรายและเกณฑ์เป็นค่าเริ่มต้นที่ปรับได้ — ควรตรวจกับกลุ่มการพยาบาลของโรงพยาบาล
 */

export type LevelKey = "1" | "2" | "3" | "4" | "5" | "unknown";

export interface StaffCount {
  /** พยาบาลวิชาชีพ */
  rn: number;
  /** พยาบาลเทคนิค / ผู้ช่วยพยาบาล */
  pn: number;
  /** พนักงานผู้ช่วยเหลือคนไข้ (ไม่นับใน Productivity) */
  na: number;
}

export interface ProdSettings {
  /** ชั่วโมงการพยาบาลต่อผู้ป่วยหนึ่งราย ตามระดับคัดกรอง */
  hours: Record<LevelKey, number>;
  /** ชั่วโมงทำงานจริงต่อคนต่อเวร (8 ชม. หักพัก) */
  hoursPerStaff: number;
  /** นับพยาบาลเทคนิค/ผู้ช่วยพยาบาลเป็นกำลังการพยาบาลด้วย */
  countPn: boolean;
  /** ต่ำกว่า low = กำลังคนมากเกินงาน, สูงกว่า high = งานมากเกินกำลังคน */
  low: number;
  high: number;
  /** จำนวนเจ้าหน้าที่ตามปกติของแต่ละเวร (ใช้เมื่อยังไม่ได้บันทึกเวรนั้น) */
  defaults: Record<Shift, StaffCount>;
}

export const DEFAULT_PROD_SETTINGS: ProdSettings = {
  hours: { "1": 3.2, "2": 2.5, "3": 1, "4": 0.5, "5": 0.24, unknown: 0.5 },
  hoursPerStaff: 7,
  countPn: true,
  low: 90,
  high: 110,
  defaults: {
    night: { rn: 3, pn: 1, na: 1 },
    morning: { rn: 4, pn: 1, na: 2 },
    afternoon: { rn: 4, pn: 1, na: 2 },
  },
};

export const LEVEL_KEYS: LevelKey[] = [...(TRIAGE_LEVELS as readonly string[]), "unknown"] as LevelKey[];

/* ---------------- เก็บค่าในเบราว์เซอร์ ---------------- */

const SETTINGS_KEY = "er-report.productivity";
const STAFF_KEY = "er-report.staff";

function load<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage ถูกปิด */
  }
}

const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d);

function cleanStaff(v: Partial<StaffCount> | undefined, d: StaffCount): StaffCount {
  return { rn: n(v?.rn, d.rn), pn: n(v?.pn, d.pn), na: n(v?.na, d.na) };
}

export function getProdSettings(): ProdSettings {
  const raw = load<Partial<ProdSettings>>(SETTINGS_KEY) ?? {};
  const d = DEFAULT_PROD_SETTINGS;
  const hours = { ...d.hours };
  for (const k of LEVEL_KEYS) hours[k] = n(raw.hours?.[k], d.hours[k]);
  return {
    hours,
    hoursPerStaff: n(raw.hoursPerStaff, d.hoursPerStaff) || d.hoursPerStaff,
    countPn: typeof raw.countPn === "boolean" ? raw.countPn : d.countPn,
    low: n(raw.low, d.low),
    high: n(raw.high, d.high),
    defaults: {
      night: cleanStaff(raw.defaults?.night, d.defaults.night),
      morning: cleanStaff(raw.defaults?.morning, d.defaults.morning),
      afternoon: cleanStaff(raw.defaults?.afternoon, d.defaults.afternoon),
    },
  };
}

export function setProdSettings(s: ProdSettings): void {
  save(SETTINGS_KEY, s);
}

export type StaffMap = Record<string, StaffCount>;

export const staffKey = (date: string, shift: Shift) => `${date}|${shift}`;

export function getStaffMap(): StaffMap {
  const raw = load<Record<string, Partial<StaffCount>>>(STAFF_KEY) ?? {};
  const out: StaffMap = {};
  for (const [k, v] of Object.entries(raw)) {
    if (/^\d{4}-\d{2}-\d{2}\|(night|morning|afternoon)$/.test(k)) out[k] = cleanStaff(v, { rn: 0, pn: 0, na: 0 });
  }
  return out;
}

export function setStaffMap(m: StaffMap): void {
  save(STAFF_KEY, m);
}

/* ---------------- คำนวณ ---------------- */

export type ProdStatus = "low" | "ok" | "high" | "nostaff";

export interface ShiftProductivity {
  date: string;
  shift: Shift;
  patients: number;
  byLevel: Record<LevelKey, number>;
  /** ชั่วโมงการพยาบาลที่ผู้ป่วยต้องการ */
  requiredHours: number;
  staff: StaffCount;
  /** บันทึกจำนวนเจ้าหน้าที่ไว้แล้ว (ไม่ใช่ค่าเริ่มต้น) */
  recorded: boolean;
  /** จำนวนพยาบาลที่นับใน Productivity */
  nurses: number;
  availableHours: number;
  /** null = ไม่มีพยาบาล */
  productivity: number | null;
  /** จำนวนพยาบาลที่ควรมีเพื่อให้ Productivity = 100% */
  neededNurses: number;
  status: ProdStatus;
}

export function nursesOf(staff: StaffCount, s: ProdSettings): number {
  return staff.rn + (s.countPn ? staff.pn : 0);
}

export function statusOf(p: number | null, s: ProdSettings): ProdStatus {
  if (p === null) return "nostaff";
  if (p < s.low) return "low";
  if (p > s.high) return "high";
  return "ok";
}

export function computeShift(
  rows: ErVisit[],
  date: string,
  shift: Shift,
  staff: StaffCount,
  recorded: boolean,
  s: ProdSettings,
): ShiftProductivity {
  const byLevel = Object.fromEntries(LEVEL_KEYS.map((k) => [k, 0])) as Record<LevelKey, number>;
  for (const v of rows) {
    const k = (v.triage_level && v.triage_level in s.hours ? v.triage_level : "unknown") as LevelKey;
    byLevel[k]++;
  }
  const requiredHours = LEVEL_KEYS.reduce((sum, k) => sum + byLevel[k] * s.hours[k], 0);
  const nurses = nursesOf(staff, s);
  const availableHours = nurses * s.hoursPerStaff;
  const productivity = availableHours > 0 ? (requiredHours * 100) / availableHours : null;
  return {
    date,
    shift,
    patients: rows.length,
    byLevel,
    requiredHours,
    staff,
    recorded,
    nurses,
    availableHours,
    productivity,
    neededNurses: s.hoursPerStaff > 0 ? requiredHours / s.hoursPerStaff : 0,
    status: statusOf(productivity, s),
  };
}

/** Productivity ทุกเวรในช่วงวันที่ (เรียงจากใหม่ไปเก่า) */
export function productivityTable(
  visits: ErVisit[],
  from: string,
  to: string,
  staffMap: StaffMap,
  s: ProdSettings,
  isFuture: (date: string, shift: Shift) => boolean = () => false,
): ShiftProductivity[] {
  const groups = new Map<string, ErVisit[]>();
  for (const v of visits) {
    const sh = shiftOf(v.vsttime);
    if (!sh) continue;
    const k = staffKey(v.vstdate, sh);
    const g = groups.get(k);
    if (g) g.push(v);
    else groups.set(k, [v]);
  }
  const out: ShiftProductivity[] = [];
  for (const date of eachDate(from, to)) {
    for (const shift of SHIFT_ORDER) {
      if (isFuture(date, shift)) continue;
      const k = staffKey(date, shift);
      const rec = staffMap[k];
      out.push(computeShift(groups.get(k) ?? [], date, shift, rec ?? s.defaults[shift], !!rec, s));
    }
  }
  return out.reverse();
}

export interface ProdSummary {
  shifts: number;
  avg: number | null;
  low: number;
  ok: number;
  high: number;
  byShift: Record<Shift, { shifts: number; avg: number | null; patients: number }>;
}

export function summarizeProductivity(rows: ShiftProductivity[]): ProdSummary {
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const vals = rows.map((r) => r.productivity).filter((p): p is number => p !== null);
  const byShift = {} as ProdSummary["byShift"];
  for (const sh of SHIFT_ORDER) {
    const rs = rows.filter((r) => r.shift === sh);
    byShift[sh] = {
      shifts: rs.length,
      avg: avg(rs.map((r) => r.productivity).filter((p): p is number => p !== null)),
      patients: rs.reduce((a, r) => a + r.patients, 0),
    };
  }
  return {
    shifts: rows.length,
    avg: avg(vals),
    low: rows.filter((r) => r.status === "low").length,
    ok: rows.filter((r) => r.status === "ok").length,
    high: rows.filter((r) => r.status === "high").length,
    byShift,
  };
}

export const STATUS_LABEL: Record<ProdStatus, string> = {
  low: "กำลังคนมากกว่างาน",
  ok: "เหมาะสม",
  high: "งานมากกว่ากำลังคน",
  nostaff: "ไม่มีข้อมูลพยาบาล",
};
