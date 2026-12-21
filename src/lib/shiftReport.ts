import type { ErDataSource } from "./dataSource";
import { emsShift, type EmsRun } from "./ems";
import {
  computeShift,
  escortLoad,
  staffKey,
  STATUS_LABEL,
  type ProdSettings,
  type ProdStatus,
  type StaffMap,
} from "./productivity";
import { TRIAGE_LEVELS } from "./report";
import { addDays, inShift, isDeath, isPending, SHIFT_INFO, shiftStatus, type ShiftRef } from "./shift";
import type { ErVisit } from "./types";
import { summarizeWait } from "./waitTime";

/**
 * สรุปรายเวรสำหรับส่งแจ้งเตือน — มีเฉพาะตัวเลขรวม ไม่มีชื่อ, HN หรือข้อมูลระบุตัวผู้ป่วย
 */
export interface ShiftReport {
  ref: ShiftRef;
  hospitalName: string;
  /** เวรยังไม่จบ (ส่งระหว่างเวร) */
  partial: boolean;
  patients: number;
  /** ระดับ 1–5 และ "?" = ไม่ระบุ */
  byLevel: Record<string, number>;
  admit: number;
  referOut: number;
  referIn: number;
  death: number;
  pending: number;
  /** null = ไม่มีข้อมูล EMS */
  ems: number | null;
  wait: {
    measured: number;
    met: number;
    /** ระดับ 1–2 ที่พบแพทย์เกินเกณฑ์ */
    criticalOver: number;
    triageMeasured: number;
    triageMet: number;
  } | null;
  staff: {
    rn: number;
    pn: number;
    na: number;
    recorded: boolean;
    productivity: number | null;
    productivityBase: number | null;
    lostHours: number;
    status: ProdStatus;
    statusLabel: string;
  } | null;
  generatedAt: Date;
  sender: string;
}

export function buildShiftReport(input: {
  ref: ShiftRef;
  /** ผู้ป่วยของวันนั้น (และวันก่อนหน้า ถ้ามี — ใช้คิดเวลาส่งต่อที่คร่อมเวร) */
  visits: ErVisit[];
  emsRuns: EmsRun[] | null;
  settings: ProdSettings | null;
  staffMap: StaffMap | null;
  hospitalName: string;
  sender: string;
  now?: Date;
}): ShiftReport {
  const { ref } = input;
  const now = input.now ?? new Date();
  const rows = input.visits.filter((v) => inShift(v, ref));
  const byLevel: Record<string, number> = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0, "?": 0 };
  for (const v of rows) {
    const k = v.triage_level && (TRIAGE_LEVELS as readonly string[]).includes(v.triage_level) ? v.triage_level : "?";
    byLevel[k]++;
  }
  const w = summarizeWait(rows);
  const wait =
    w.hasDoctorTime || w.hasTriageTime
      ? {
          measured: w.measured,
          met: w.met,
          criticalOver: w.levels.filter((l) => l.level === "1" || l.level === "2").reduce((n, l) => n + l.over, 0),
          triageMeasured: w.triage.measured,
          triageMet: w.triage.met,
        }
      : null;

  let staff: ShiftReport["staff"] = null;
  if (input.settings) {
    const s = input.settings;
    const key = staffKey(ref.date, ref.shift);
    const saved = input.staffMap?.[key];
    const count = saved ?? s.defaults[ref.shift];
    const load = escortLoad(input.visits, input.emsRuns, s).get(key);
    const p = computeShift(rows, ref.date, ref.shift, count, !!saved, s, load);
    staff = {
      rn: count.rn,
      pn: count.pn,
      na: count.na,
      recorded: !!saved,
      productivity: p.productivity,
      productivityBase: p.productivityBase,
      lostHours: p.lostHours,
      status: p.status,
      statusLabel: STATUS_LABEL[p.status],
    };
  }

  return {
    ref,
    hospitalName: input.hospitalName,
    partial: shiftStatus(ref, now) !== "past",
    patients: rows.length,
    byLevel,
    admit: rows.filter((v) => !!v.an).length,
    referOut: rows.filter((v) => !!v.refer_out).length,
    referIn: rows.filter((v) => !!v.refer_in).length,
    death: rows.filter(isDeath).length,
    pending: rows.filter(isPending).length,
    ems: input.emsRuns ? input.emsRuns.filter((r) => r.date === ref.date && emsShift(r) === ref.shift).length : null,
    wait,
    staff,
    generatedAt: now,
    sender: input.sender,
  };
}

/** ดึงข้อมูลล่าสุดจากฐานข้อมูลแล้วสร้างสรุปเวร (ใช้ทั้งการส่งเองและส่งอัตโนมัติ) */
export async function collectShiftReport(ds: ErDataSource, ref: ShiftRef): Promise<ShiftReport> {
  const range = { from: addDays(ref.date, -1), to: ref.date };
  const [visits, ems, settings, staffMap] = await Promise.all([
    ds.fetchVisits(range),
    ds.fetchEms({ from: ref.date, to: ref.date }).catch(() => null),
    ds.staffStore.loadSettings().catch(() => null),
    ds.staffStore.loadStaff(ref.date, ref.date).catch(() => null),
  ]);
  return buildShiftReport({
    ref,
    visits: visits.visits,
    emsRuns: ems && ems.columns ? ems.runs : null,
    settings,
    staffMap,
    hospitalName: ds.info.hospitalName || ds.info.hospitalCode,
    sender: ds.info.userName,
  });
}

export const shiftTitle = (ref: ShiftRef) => `${SHIFT_INFO[ref.shift].name} (${SHIFT_INFO[ref.shift].time} น.)`;
