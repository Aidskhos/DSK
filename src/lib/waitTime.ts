import { TRIAGE_LEVELS } from "./report";
import type { ErVisit } from "./types";

/**
 * เกณฑ์ระยะเวลารอคอย
 * - พยาบาลจุดคัดกรองประเมินอาการแรกรับภายใน 4 นาที
 * - รอพบแพทย์ตามระดับความเร่งด่วน
 */
export const TRIAGE_TARGET_MIN = 4;

export const WAIT_TARGET: Record<string, { minutes: number; color: string; name: string; text: string }> = {
  "1": { minutes: 0, color: "แดง", name: "วิกฤต (Resuscitation)", text: "ตรวจรักษาทันที (0 นาที)" },
  "2": { minutes: 10, color: "ส้ม", name: "ฉุกเฉิน (Emergency)", text: "รอพบแพทย์ภายใน 10 นาที" },
  "3": { minutes: 30, color: "เหลือง", name: "เร่งด่วน (Urgent)", text: "รอพบแพทย์ภายใน 30 นาที" },
  "4": { minutes: 60, color: "เขียว", name: "เร่งด่วนน้อย (Semi-urgent)", text: "รอพบแพทย์ภายใน 60 นาที" },
  "5": { minutes: 120, color: "ขาว", name: "ไม่ฉุกเฉิน (Non-urgent)", text: "รอพบแพทย์ภายใน 120 นาที" },
};

/** ช่วงเวลาที่ยอมรับว่าเป็นข้อมูลจริง (กันเวลาที่บันทึกผิด เช่น พบแพทย์ก่อนมาถึง หรือห่างกันหลายวัน) */
const MAX_VALID_MIN = 24 * 60;

/** ผลต่างนาที b − a; รองรับค่าที่มีแต่เวลา (ข้ามเที่ยงคืน) และคืน null ถ้าข้อมูลไม่สมเหตุสมผล */
export function diffMinutes(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  let d = b - a;
  // ค่าที่มีแต่เวลา: พบแพทย์ 00:20 หลังมาถึง 23:50 → +1 วัน
  if (d < -60 && a < 1440 && b < 1440) d += 1440;
  if (d < 0 || d > MAX_VALID_MIN) return null;
  return d;
}

/** จุดเริ่มนับเวลารอพบแพทย์: เวลาคัดกรอง (ถ้ามี) ไม่เช่นนั้นใช้เวลามาถึง */
export function waitStart(v: ErVisit): number | null {
  return v.triage_min ?? v.arrive_min;
}

export function waitForDoctor(v: ErVisit): number | null {
  return diffMinutes(waitStart(v), v.doctor_min);
}

export function waitForTriage(v: ErVisit): number | null {
  return diffMinutes(v.arrive_min, v.triage_min);
}

export function targetFor(v: ErVisit): number | null {
  return v.triage_level && WAIT_TARGET[v.triage_level] ? WAIT_TARGET[v.triage_level].minutes : null;
}

export type WaitState = "met" | "over" | "waiting" | "waiting-over" | "unknown";

/**
 * สถานะการรอพบแพทย์ของผู้ป่วยหนึ่งราย
 * @param nowMin นาทีปัจจุบันนับจาก 00:00 ของ vstdate (ใช้กับผู้ป่วยที่ยังไม่พบแพทย์) — null = ไม่ประเมินการรอขณะนี้
 */
export function waitState(v: ErVisit, nowMin: number | null): { state: WaitState; minutes: number | null; target: number | null } {
  const target = targetFor(v);
  const w = waitForDoctor(v);
  if (w !== null) return { state: target === null ? "unknown" : w <= target ? "met" : "over", minutes: w, target };
  const start = waitStart(v);
  if (nowMin !== null && start !== null && v.doctor_min === null) {
    const waiting = nowMin - start;
    if (waiting >= 0 && waiting <= MAX_VALID_MIN) {
      return { state: target !== null && waiting > target ? "waiting-over" : "waiting", minutes: waiting, target };
    }
  }
  return { state: "unknown", minutes: null, target };
}

/** นาทีปัจจุบันนับจาก 00:00 ของวันที่ (เวลาท้องถิ่น) */
export function minutesSince(date: string, now = new Date()): number {
  const [y, m, d] = date.split("-").map(Number);
  return Math.floor((now.getTime() - new Date(y, m - 1, d).getTime()) / 60000);
}

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo));
}

export interface LevelWait {
  level: string;
  target: number;
  total: number;
  /** มีเวลามาถึงและเวลาพบแพทย์ครบ */
  measured: number;
  met: number;
  over: number;
  median: number | null;
  p90: number | null;
  max: number | null;
}

export interface WaitSummary {
  levels: LevelWait[];
  measured: number;
  met: number;
  median: number | null;
  triage: { measured: number; met: number; median: number | null };
  /** มีคอลัมน์เวลาพบแพทย์/คัดกรองในข้อมูลบ้างหรือไม่ */
  hasDoctorTime: boolean;
  hasTriageTime: boolean;
}

export function summarizeWait(rows: ErVisit[]): WaitSummary {
  const all: number[] = [];
  const tri: number[] = [];
  let met = 0;
  let triMet = 0;
  const levels = TRIAGE_LEVELS.map((level) => {
    const target = WAIT_TARGET[level].minutes;
    const lr = rows.filter((r) => r.triage_level === level);
    const waits = lr.map(waitForDoctor).filter((w): w is number => w !== null).sort((a, b) => a - b);
    const lm = waits.filter((w) => w <= target).length;
    met += lm;
    all.push(...waits);
    return {
      level,
      target,
      total: lr.length,
      measured: waits.length,
      met: lm,
      over: waits.length - lm,
      median: percentile(waits, 0.5),
      p90: percentile(waits, 0.9),
      max: waits.length ? waits[waits.length - 1] : null,
    };
  });
  for (const r of rows) {
    const t = waitForTriage(r);
    if (t !== null) {
      tri.push(t);
      if (t <= TRIAGE_TARGET_MIN) triMet++;
    }
  }
  all.sort((a, b) => a - b);
  tri.sort((a, b) => a - b);
  return {
    levels,
    measured: all.length,
    met,
    median: percentile(all, 0.5),
    triage: { measured: tri.length, met: triMet, median: percentile(tri, 0.5) },
    hasDoctorTime: rows.some((r) => r.doctor_min !== null),
    hasTriageTime: rows.some((r) => r.triage_min !== null),
  };
}

export function fmtMin(m: number | null): string {
  if (m === null) return "-";
  if (m < 60) return `${m} นาที`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} ชม. ${r} นาที` : `${h} ชม.`;
}
