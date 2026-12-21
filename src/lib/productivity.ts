import { emsShift, type EmsRun } from "./ems";
import { normTime, shiftOf, type Shift, TRIAGE_LEVELS } from "./report";
import { addDays, SHIFT_INFO, SHIFT_ORDER } from "./shift";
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
  /** ชั่วโมงพยาบาลที่ออกไปส่งต่อ/EMS ตามจริง (กรอกเอง) — ไม่มี = คำนวณอัตโนมัติ */
  lost?: number | null;
}

/** การเสียอัตรากำลังเมื่อพยาบาลออกไปกับรถส่งต่อ (refer) หรือออก EMS */
export interface EscortSettings {
  /** พยาบาลที่ไปกับผู้ป่วยส่งต่อ 1 ครั้ง (คน) */
  referNurses: number;
  /** เวลาไป-กลับต่อครั้ง (ชม.) เมื่อไม่ได้กำหนดตามโรงพยาบาลปลายทาง */
  referHours: number;
  /** นับเฉพาะการส่งต่อของผู้ป่วยระดับเหล่านี้ */
  referLevels: Record<LevelKey, boolean>;
  /** เวลาไป-กลับตามรหัสโรงพยาบาลปลายทาง (ชม.) */
  byHosp: Record<string, number>;
  /** หักเวลาออก EMS ด้วย (เมื่อพยาบาล ER เป็นทีม EMS) */
  ems: boolean;
  emsNurses: number;
  emsHours: number;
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
  escort: EscortSettings;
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
  escort: {
    referNurses: 1,
    referHours: 2,
    referLevels: { "1": true, "2": true, "3": true, "4": true, "5": true, unknown: true },
    byHosp: {},
    ems: false,
    emsNurses: 1,
    emsHours: 1,
  },
};

export type StaffField = "rn" | "pn" | "na";
export const STAFF_FIELDS: StaffField[] = ["rn", "pn", "na"];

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
  const out: StaffCount = { rn: n(v?.rn, d.rn), pn: n(v?.pn, d.pn), na: n(v?.na, d.na) };
  if (typeof v?.lost === "number" && Number.isFinite(v.lost) && v.lost >= 0) out.lost = v.lost;
  return out;
}

export function cleanEscort(raw: Partial<EscortSettings> | undefined): EscortSettings {
  const d = DEFAULT_PROD_SETTINGS.escort;
  const levels = { ...d.referLevels };
  for (const k of LEVEL_KEYS) if (typeof raw?.referLevels?.[k] === "boolean") levels[k] = raw.referLevels[k];
  const byHosp: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw?.byHosp ?? {})) {
    if (/^[A-Za-z0-9]{1,10}$/.test(k) && typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 48) byHosp[k] = v;
  }
  return {
    referNurses: n(raw?.referNurses, d.referNurses),
    referHours: n(raw?.referHours, d.referHours),
    referLevels: levels,
    byHosp,
    ems: typeof raw?.ems === "boolean" ? raw.ems : d.ems,
    emsNurses: n(raw?.emsNurses, d.emsNurses),
    emsHours: n(raw?.emsHours, d.emsHours),
  };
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
    escort: cleanEscort(raw.escort),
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

/* ---------------- เวลาที่พยาบาลออกนอก ER ---------------- */

export interface EscortLoad {
  /** จำนวนครั้งที่ออกไปส่งต่อ (นับในเวรที่เริ่มออก) */
  refers: number;
  /** ชั่วโมงพยาบาลที่ใช้ไปกับการส่งต่อในเวรนี้ */
  referHours: number;
  ems: number;
  emsHours: number;
}

const emptyLoad = (): EscortLoad => ({ refers: 0, referHours: 0, ems: 0, emsHours: 0 });

/** นาทีของเวลาส่งต่อ นับจาก 00:00 ของวันที่มา (ข้ามเที่ยงคืนได้) */
export function referStartMin(v: ErVisit): number | null {
  const arrive = v.arrive_min ?? (v.vsttime ? Number(v.vsttime.slice(0, 2)) * 60 + Number(v.vsttime.slice(3, 5)) : null);
  const t = normTime(v.refer_time);
  if (t) {
    let m = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    if (arrive !== null && m < arrive - 60) m += 1440;
    return m;
  }
  return arrive;
}

/**
 * แบ่งชั่วโมงที่พยาบาลออกไป (ส่งต่อ / EMS) ลงเวรที่ทับช่วงเวลานั้น
 * เช่น ออกส่งต่อ 15:00 ไป-กลับ 2 ชม. → เวรเช้า 1 ชม. + เวรบ่าย 1 ชม.
 */
export function escortLoad(visits: ErVisit[], emsRuns: EmsRun[] | null, s: ProdSettings): Map<string, EscortLoad> {
  const out = new Map<string, EscortLoad>();
  const get = (k: string) => {
    let l = out.get(k);
    if (!l) out.set(k, (l = emptyLoad()));
    return l;
  };
  const spread = (date: string, start: number, minutes: number, nurses: number, kind: "refer" | "ems") => {
    const end = start + minutes;
    for (let day = Math.floor(start / 1440); day * 1440 < end; day++) {
      const d = addDays(date, day);
      for (const sh of SHIFT_ORDER) {
        const a = day * 1440 + SHIFT_INFO[sh].start * 60;
        const b = day * 1440 + SHIFT_INFO[sh].end * 60;
        const overlap = Math.min(end, b) - Math.max(start, a);
        const l = get(staffKey(d, sh));
        if (start >= a && start < b) kind === "refer" ? l.refers++ : l.ems++;
        if (overlap > 0) {
          const h = (overlap / 60) * nurses;
          if (kind === "refer") l.referHours += h;
          else l.emsHours += h;
        }
      }
    }
  };
  const e = s.escort;
  for (const v of visits) {
    if (!v.refer_out) continue;
    const lv = (v.triage_level && v.triage_level in e.referLevels ? v.triage_level : "unknown") as LevelKey;
    if (!e.referLevels[lv]) continue;
    const start = referStartMin(v);
    if (start === null) continue;
    const byHosp = v.refer_hospcode ? e.byHosp[v.refer_hospcode] : undefined;
    const hours = byHosp ?? e.referHours;
    spread(v.vstdate, start, hours * 60, e.referNurses, "refer");
  }
  if (e.ems && emsRuns) {
    for (const r of emsRuns) {
      if (r.minute === null || !emsShift(r)) continue;
      spread(r.date, r.minute, e.emsHours * 60, e.emsNurses, "ems");
    }
  }
  return out;
}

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
  /** เวลาที่พยาบาลออกไปส่งต่อ / EMS ในเวรนี้ */
  escort: EscortLoad;
  /** ชั่วโมงพยาบาลที่เสียไป (กรอกเอง หรือคำนวณจากการส่งต่อ/EMS) */
  lostHours: number;
  lostManual: boolean;
  /** ชั่วโมงพยาบาลที่อยู่ใน ER จริง = availableHours − lostHours */
  effectiveHours: number;
  /** Productivity ก่อนหักเวลาออกไปส่งต่อ */
  productivityBase: number | null;
  /** Productivity หลังหักเวลาออกไปส่งต่อ/EMS (ค่าหลัก) — null = ไม่มีพยาบาลเหลือใน ER */
  productivity: number | null;
  /** จำนวนพยาบาลที่ควรมีเพื่อให้ Productivity = 100% (รวมคนที่ต้องออกไปส่งต่อ) */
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
  load: EscortLoad = emptyLoad(),
): ShiftProductivity {
  const byLevel = Object.fromEntries(LEVEL_KEYS.map((k) => [k, 0])) as Record<LevelKey, number>;
  for (const v of rows) {
    const k = (v.triage_level && v.triage_level in s.hours ? v.triage_level : "unknown") as LevelKey;
    byLevel[k]++;
  }
  const requiredHours = LEVEL_KEYS.reduce((sum, k) => sum + byLevel[k] * s.hours[k], 0);
  const nurses = nursesOf(staff, s);
  const availableHours = nurses * s.hoursPerStaff;
  const lostManual = typeof staff.lost === "number";
  const autoLost = load.referHours + (s.escort.ems ? load.emsHours : 0);
  const lostHours = Math.min(availableHours, lostManual ? staff.lost! : autoLost);
  const effectiveHours = availableHours - lostHours;
  const productivityBase = availableHours > 0 ? (requiredHours * 100) / availableHours : null;
  const productivity = effectiveHours > 0 ? (requiredHours * 100) / effectiveHours : null;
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
    escort: load,
    lostHours,
    lostManual,
    effectiveHours,
    productivityBase,
    productivity,
    neededNurses: s.hoursPerStaff > 0 ? (requiredHours + lostHours) / s.hoursPerStaff : 0,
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
  emsRuns: EmsRun[] | null = null,
): ShiftProductivity[] {
  const loads = escortLoad(visits, emsRuns, s);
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
      out.push(computeShift(groups.get(k) ?? [], date, shift, rec ?? s.defaults[shift], !!rec, s, loads.get(k)));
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
  refers: number;
  lostHours: number;
  /** Productivity เฉลี่ยก่อนหักเวลาออกไปส่งต่อ */
  avgBase: number | null;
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
    refers: rows.reduce((a, r) => a + r.escort.refers, 0),
    lostHours: rows.reduce((a, r) => a + r.lostHours, 0),
    avgBase: avg(rows.map((r) => r.productivityBase).filter((p): p is number => p !== null)),
    byShift,
  };
}

export const STATUS_LABEL: Record<ProdStatus, string> = {
  low: "กำลังคนมากกว่างาน",
  ok: "เหมาะสม",
  high: "งานมากกว่ากำลังคน",
  nostaff: "ไม่มีพยาบาลใน ER",
};
