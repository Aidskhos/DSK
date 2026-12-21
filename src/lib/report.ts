import type { ErVisit } from "./types";
import { targetFor, waitForDoctor, waitForTriage } from "./waitTime";

const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** วันที่จาก API อาจมาเป็น "2026-12-01", "2026-12-01T00:00:00" หรือ "2026-12-01 00:00:00" */
export function normDate(v: unknown): string {
  const s = str(v) ?? "";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return s;
  let y = Number(m[1]);
  // กันกรณีฐานข้อมูลเก็บเป็น พ.ศ.
  if (y > 2400) y -= 543;
  return `${y}-${m[2]}-${m[3]}`;
}

/** เวลาอาจมาเป็น "08:15:00", "1899-12-30T08:15:00" หรือ "08:15" */
export function normTime(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return `${m[1].padStart(2, "0")}:${m[2]}:${m[3] ?? "00"}`;
}

/**
 * แปลงค่าเวลา/วันเวลาเป็นนาทีนับจาก 00:00 ของวันที่มารับบริการ
 * - "08:15:00" → 495
 * - "2026-12-18 08:15:00" / ISO → นับรวมวัน (ข้ามวันได้)
 */
export function toMinutes(v: unknown, vstdate: string): number | null {
  const s = str(v);
  if (!s) return null;
  // วันเวลาเต็ม หรือมีแต่วันที่ (datetime ตรงเที่ยงคืนบางระบบส่งมาเป็นวันที่อย่างเดียว)
  const dm = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})|$)/);
  // ปีก่อน 1950 (เช่น 1899-12-30 ของ Delphi) = มีแต่เวลา → ใช้ส่วนเวลาด้านล่าง
  const y = dm ? (Number(dm[1]) > 2400 ? Number(dm[1]) - 543 : Number(dm[1])) : 0;
  if (dm && y >= 1950) {
    const day = Date.UTC(y, Number(dm[2]) - 1, Number(dm[3]));
    const base = Date.parse(`${vstdate}T00:00:00Z`);
    if (!Number.isFinite(base)) return null;
    return Math.round((day - base) / 60000) + Number(dm[4] ?? 0) * 60 + Number(dm[5] ?? 0);
  }
  const t = normTime(s);
  if (!t) return null;
  return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
}

export function normalizeRow(r: Record<string, unknown>): ErVisit {
  const vstdate = normDate(r.vstdate);
  const vsttime = normTime(r.vsttime);
  const fallbackArrive = vsttime ? Number(vsttime.slice(0, 2)) * 60 + Number(vsttime.slice(3, 5)) : null;
  return {
    vn: str(r.vn) ?? "",
    hn: str(r.hn) ?? "",
    vstdate,
    vsttime,
    fname: str(r.fname),
    lname: str(r.lname),
    sex: str(r.sex),
    age_y: num(r.age_y),
    pttype: str(r.pttype),
    pttype_name: str(r.pttype_name),
    emergency_type: str(r.emergency_type),
    emergency_type_name: str(r.emergency_type_name),
    triage_level: str(r.triage_level),
    triage_name: str(r.triage_name),
    er_pt_type_name: str(r.er_pt_type_name),
    dch_type: str(r.dch_type),
    dch_type_name: str(r.dch_type_name),
    pdx: str(r.pdx),
    pdx_name: str(r.pdx_name),
    an: str(r.an),
    refer_out: num(r.refer_out) === 1 ? 1 : 0,
    refer_hospcode: str(r.refer_hospcode),
    refer_hosp_name: str(r.refer_hosp_name),
    refer_reason: str(r.refer_reason),
    refer_time: normTime(r.refer_time),
    refer_in: num(r.refer_in) === 1 ? 1 : 0,
    referin_hosp_name: str(r.referin_hosp_name),
    ...visitMinutes(toMinutes(r.arrive_time, vstdate) ?? fallbackArrive, toMinutes(r.triage_time, vstdate), toMinutes(r.doctor_time, vstdate)),
  };
}

/* ---------------- เวร ---------------- */

export type Shift = "morning" | "afternoon" | "night";
export const SHIFT_LABEL: Record<Shift, string> = {
  morning: "เวรเช้า (08:00–15:59)",
  afternoon: "เวรบ่าย (16:00–23:59)",
  night: "เวรดึก (00:00–07:59)",
};

export function hourOf(t: string | null): number | null {
  if (!t) return null;
  const h = Number(t.slice(0, 2));
  return Number.isInteger(h) && h >= 0 && h < 24 ? h : null;
}

export function shiftOf(t: string | null): Shift | null {
  const h = hourOf(t);
  if (h === null) return null;
  if (h >= 8 && h < 16) return "morning";
  if (h >= 16) return "afternoon";
  return "night";
}

/* ---------------- ระดับคัดกรอง ---------------- */

export const TRIAGE_LEVELS = ["1", "2", "3", "4", "5"] as const;
export const TRIAGE_DEFAULT_NAME: Record<string, string> = {
  "1": "Resuscitation (วิกฤต)",
  "2": "Emergency (ฉุกเฉิน)",
  "3": "Urgent (เร่งด่วน)",
  "4": "Semi-urgent (เร่งด่วนน้อย)",
  "5": "Non-urgent (ไม่ฉุกเฉิน)",
};

/* ---------------- สรุปรายงาน ---------------- */

export interface CountItem {
  key: string;
  label: string;
  count: number;
}

export interface ErSummary {
  total: number;
  uniquePatients: number;
  admitted: number;
  referred: number;
  days: number;
  avgPerDay: number;
  triage: CountItem[];
  triageUnknown: number;
  shifts: CountItem[];
  hourly: { hour: number; label: string; count: number }[];
  daily: { date: string; count: number }[];
  emergencyType: CountItem[];
  disposition: CountItem[];
  pttype: CountItem[];
  topDiagnosis: CountItem[];
  ageSex: { group: string; male: number; female: number; unknown: number }[];
}

export const AGE_GROUPS: { label: string; min: number; max: number }[] = [
  { label: "0–4", min: 0, max: 4 },
  { label: "5–14", min: 5, max: 14 },
  { label: "15–24", min: 15, max: 24 },
  { label: "25–44", min: 25, max: 44 },
  { label: "45–59", min: 45, max: 59 },
  { label: "60–74", min: 60, max: 74 },
  { label: "75+", min: 75, max: 999 },
];

/** นับและเรียงจากมากไปน้อย; ถ้าเกิน maxItems จะรวมที่เหลือเป็น "อื่น ๆ" */
export function countBy(
  rows: ErVisit[],
  keyFn: (r: ErVisit) => string | null,
  labelFn: (r: ErVisit) => string | null,
  maxItems = Infinity,
  unknownLabel = "ไม่ระบุ",
): CountItem[] {
  const map = new Map<string, CountItem>();
  for (const r of rows) {
    const key = keyFn(r) ?? "__none__";
    const item = map.get(key);
    if (item) item.count++;
    else {
      const label = key === "__none__" ? unknownLabel : labelFn(r) ?? key;
      map.set(key, { key, label, count: 1 });
    }
  }
  const sorted = [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "th"));
  if (sorted.length <= maxItems) return sorted;
  const head = sorted.slice(0, maxItems - 1);
  const rest = sorted.slice(maxItems - 1).reduce((s, i) => s + i.count, 0);
  return [...head, { key: "__other__", label: "อื่น ๆ", count: rest }];
}

export function eachDate(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length < 3700) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export function summarize(rows: ErVisit[], from: string, to: string): ErSummary {
  const dates = eachDate(from, to);
  const daily = new Map(dates.map((d) => [d, 0]));
  const hourly = Array.from({ length: 24 }, () => 0);
  const shiftCount: Record<Shift, number> = { morning: 0, afternoon: 0, night: 0 };
  const triageCount = new Map<string, { count: number; name: string | null }>();
  let triageUnknown = 0;
  let admitted = 0;
  let referred = 0;
  const hns = new Set<string>();
  const ageSex = AGE_GROUPS.map((g) => ({ group: g.label, male: 0, female: 0, unknown: 0 }));

  for (const r of rows) {
    hns.add(r.hn);
    if (daily.has(r.vstdate)) daily.set(r.vstdate, (daily.get(r.vstdate) ?? 0) + 1);
    const h = hourOf(r.vsttime);
    if (h !== null) hourly[h]++;
    const s = shiftOf(r.vsttime);
    if (s) shiftCount[s]++;
    if (r.an) admitted++;
    if (r.refer_out) referred++;

    const lvl = r.triage_level;
    if (lvl && (TRIAGE_LEVELS as readonly string[]).includes(lvl)) {
      const t = triageCount.get(lvl) ?? { count: 0, name: r.triage_name };
      t.count++;
      triageCount.set(lvl, t);
    } else triageUnknown++;

    if (r.age_y !== null) {
      const g = AGE_GROUPS.findIndex((a) => r.age_y! >= a.min && r.age_y! <= a.max);
      if (g >= 0) {
        if (r.sex === "1") ageSex[g].male++;
        else if (r.sex === "2") ageSex[g].female++;
        else ageSex[g].unknown++;
      }
    }
  }

  const total = rows.length;
  return {
    total,
    uniquePatients: hns.size,
    admitted,
    referred,
    days: dates.length,
    avgPerDay: dates.length ? total / dates.length : 0,
    triage: TRIAGE_LEVELS.map((l) => ({
      key: l,
      label: triageCount.get(l)?.name ?? TRIAGE_DEFAULT_NAME[l],
      count: triageCount.get(l)?.count ?? 0,
    })),
    triageUnknown,
    shifts: (Object.keys(SHIFT_LABEL) as Shift[]).map((k) => ({
      key: k,
      label: SHIFT_LABEL[k],
      count: shiftCount[k],
    })),
    hourly: hourly.map((count, hour) => ({ hour, label: `${String(hour).padStart(2, "0")}:00`, count })),
    daily: [...daily.entries()].map(([date, count]) => ({ date, count })),
    emergencyType: countBy(rows, (r) => r.emergency_type, (r) => r.emergency_type_name, 6),
    disposition: countBy(rows, (r) => r.dch_type, (r) => r.dch_type_name, 8),
    pttype: countBy(rows, (r) => r.pttype, (r) => r.pttype_name, 8),
    topDiagnosis: countBy(
      rows.filter((r) => r.pdx),
      (r) => r.pdx,
      (r) => (r.pdx_name ? `${r.pdx} ${r.pdx_name}` : r.pdx),
      10,
    ).filter((i) => i.key !== "__other__"),
    ageSex,
  };
}

/* ---------------- การแสดงผล ---------------- */

const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

/** 2026-12-18 -> 18 ธ.ค. 2569 */
export function thaiDate(iso: string, withYear = true): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const d = `${Number(m[3])} ${TH_MONTHS[Number(m[2]) - 1]}`;
  return withYear ? `${d} ${Number(m[1]) + 543}` : d;
}

export function sexLabel(s: string | null): string {
  return s === "1" ? "ชาย" : s === "2" ? "หญิง" : "-";
}

/** CSV (มี BOM ให้ Excel อ่านภาษาไทยได้) */
export function toCsv(rows: ErVisit[]): string {
  const head = [
    "VN", "HN", "วันที่", "เวลา", "ชื่อ", "นามสกุล", "เพศ", "อายุ(ปี)", "ระดับคัดกรอง",
    "ประเภทฉุกเฉิน", "สิทธิ", "Dx หลัก", "ชื่อโรค", "การจำหน่าย", "Admit(AN)", "ส่งต่อ",
    "รอคัดกรอง(นาที)", "รอพบแพทย์(นาที)", "เกณฑ์(นาที)", "ตามเกณฑ์",
  ];
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((r) =>
    [
      r.vn, r.hn, r.vstdate, r.vsttime, r.fname, r.lname, sexLabel(r.sex), r.age_y,
      r.triage_name ?? r.triage_level, r.emergency_type_name, r.pttype_name ?? r.pttype,
      r.pdx, r.pdx_name, r.dch_type_name, r.an, r.refer_out ? "ใช่" : "",
      ...waitCsv(r),
    ].map(esc).join(","),
  );
  return "\uFEFF" + [head.join(","), ...lines].join("\r\n");
}

function waitCsv(r: ErVisit): unknown[] {
  const doc = waitForDoctor(r);
  const target = targetFor(r);
  return [waitForTriage(r), doc, target, doc === null || target === null ? "" : doc <= target ? "ใช่" : "เกิน"];
}

/**
 * ทำให้เวลามาถึง/คัดกรอง/พบแพทย์เรียงต่อกัน: ค่าที่มีแต่เวลาและน้อยกว่าเวลาก่อนหน้ามาก
 * แปลว่าข้ามเที่ยงคืน (เช่น มาถึง 23:58 คัดกรอง 00:03) → บวก 1 วัน
 */
function visitMinutes(arrive: number | null, triage: number | null, doctor: number | null) {
  const after = (prev: number | null, t: number | null) =>
    prev !== null && t !== null && t < 1440 && t < prev - 60 ? t + 1440 : t;
  const triage2 = after(arrive, triage);
  return { arrive_min: arrive, triage_min: triage2, doctor_min: after(triage2 ?? arrive, doctor) };
}
