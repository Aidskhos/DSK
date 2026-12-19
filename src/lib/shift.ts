import { isoLocal } from "./dateRange";
import { hourOf, shiftOf, type Shift } from "./report";
import type { ErVisit } from "./types";

/** เวรเรียงตามเวลาในหนึ่งวัน: ดึก (00–08) → เช้า (08–16) → บ่าย (16–24) */
export const SHIFT_ORDER: Shift[] = ["night", "morning", "afternoon"];

export const SHIFT_INFO: Record<Shift, { name: string; short: string; start: number; end: number; time: string; icon: string }> = {
  night: { name: "เวรดึก", short: "ดึก", start: 0, end: 8, time: "00:00–07:59", icon: "☾" },
  morning: { name: "เวรเช้า", short: "เช้า", start: 8, end: 16, time: "08:00–15:59", icon: "☀" },
  afternoon: { name: "เวรบ่าย", short: "บ่าย", start: 16, end: 24, time: "16:00–23:59", icon: "◐" },
};

export interface ShiftRef {
  /** YYYY-MM-DD */
  date: string;
  shift: Shift;
}

export function currentShift(now = new Date()): ShiftRef {
  const h = now.getHours();
  return { date: isoLocal(now), shift: h < 8 ? "night" : h < 16 ? "morning" : "afternoon" };
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return isoLocal(new Date(y, m - 1, d + n));
}

/** เลื่อนไปเวรก่อนหน้า (-1) หรือถัดไป (+1) ข้ามวันได้ */
export function stepShift(ref: ShiftRef, dir: 1 | -1): ShiftRef {
  const i = SHIFT_ORDER.indexOf(ref.shift) + dir;
  if (i < 0) return { date: addDays(ref.date, -1), shift: SHIFT_ORDER[SHIFT_ORDER.length - 1] };
  if (i >= SHIFT_ORDER.length) return { date: addDays(ref.date, 1), shift: SHIFT_ORDER[0] };
  return { date: ref.date, shift: SHIFT_ORDER[i] };
}

export type ShiftStatus = "past" | "active" | "future";

export function shiftStatus(ref: ShiftRef, now = new Date()): ShiftStatus {
  const cur = currentShift(now);
  if (ref.date === cur.date && ref.shift === cur.shift) return "active";
  const key = (r: ShiftRef) => `${r.date}#${SHIFT_ORDER.indexOf(r.shift)}`;
  return key(ref) < key(cur) ? "past" : "future";
}

export function inShift(v: ErVisit, ref: ShiftRef): boolean {
  return v.vstdate === ref.date && shiftOf(v.vsttime) === ref.shift;
}

/** ยังไม่บันทึกการจำหน่าย และไม่ได้ admit / ส่งต่อ — ใช้ติดตามตอนส่งเวร */
export function isPending(v: ErVisit): boolean {
  return !v.dch_type && !v.dch_type_name && !v.an && !v.refer_out;
}

export function isDeath(v: ErVisit): boolean {
  return /เสียชีวิต|ตาย|dead|death|expire/i.test(v.dch_type_name ?? "");
}

export function isCritical(v: ErVisit): boolean {
  return v.triage_level === "1" || v.triage_level === "2";
}

/** จำนวนรายชั่วโมงเฉพาะชั่วโมงในเวร */
export function shiftHourly(rows: ErVisit[], shift: Shift): { label: string; count: number }[] {
  const { start, end } = SHIFT_INFO[shift];
  const out = Array.from({ length: end - start }, (_, i) => ({ label: `${String(start + i).padStart(2, "0")}:00`, count: 0 }));
  for (const r of rows) {
    const h = hourOf(r.vsttime);
    if (h !== null && h >= start && h < end) out[h - start].count++;
  }
  return out;
}
