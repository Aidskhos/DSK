import type { DateRange } from "./types";

export type Preset = "today" | "yesterday" | "7d" | "30d" | "month" | "lastMonth" | "fiscal" | "custom";

export const PRESET_LABEL: Record<Exclude<Preset, "custom">, string> = {
  today: "วันนี้",
  yesterday: "เมื่อวาน",
  "7d": "7 วัน",
  "30d": "30 วัน",
  month: "เดือนนี้",
  lastMonth: "เดือนก่อน",
  fiscal: "ปีงบประมาณ",
};

/** YYYY-MM-DD ตามเวลาท้องถิ่น */
export function isoLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function presetRange(p: Exclude<Preset, "custom">, now = new Date()): DateRange {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const day = (yy: number, mm: number, dd: number) => isoLocal(new Date(yy, mm, dd));
  switch (p) {
    case "today":
      return { from: day(y, m, d), to: day(y, m, d) };
    case "yesterday":
      return { from: day(y, m, d - 1), to: day(y, m, d - 1) };
    case "7d":
      return { from: day(y, m, d - 6), to: day(y, m, d) };
    case "30d":
      return { from: day(y, m, d - 29), to: day(y, m, d) };
    case "month":
      return { from: day(y, m, 1), to: day(y, m, d) };
    case "lastMonth":
      return { from: day(y, m - 1, 1), to: day(y, m, 0) };
    case "fiscal": {
      // ปีงบประมาณไทย: 1 ต.ค. – 30 ก.ย.
      const fy = m >= 9 ? y : y - 1;
      return { from: day(fy, 9, 1), to: day(y, m, d) };
    }
  }
}

export function validRange(r: DateRange): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(r.from) && /^\d{4}-\d{2}-\d{2}$/.test(r.to) && r.from <= r.to;
}
