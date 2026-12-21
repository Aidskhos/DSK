import type { ErDataSource } from "./dataSource";
import {
  addNotifyLog,
  buildOutgoing,
  dueShift,
  reportHeadline,
  sendNotify,
  shiftCode,
  type NotifyConfig,
  type NotifyLogEntry,
  type NotifyStore,
} from "./notify";
import { collectShiftReport } from "./shiftReport";

/** การจองที่ค้างนานเกินนี้ (เช่น ปิดหน้าเว็บระหว่างส่ง) ให้เครื่องอื่นส่งแทนได้ */
const CLAIM_TTL_MIN = 10;

/** "202612191:ab12:ok:29411520" → รหัสเวร, ส่งเสร็จแล้วหรือยัง, เวลาที่จอง (นาที epoch) */
export function parseSent(v: string): { code: string; done: boolean; at: number } {
  const [code = "", , state, at] = (v ?? "").split(":");
  // รูปแบบเก่า "code:id" ถือว่าส่งแล้ว
  return { code, done: state === undefined || state === "ok", at: Number(at) || 0 };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * ตรวจว่าถึงเวลาส่งสรุปเวรอัตโนมัติหรือยัง แล้วส่ง (เรียกทุก 1 นาทีจากเครื่องที่เลือกให้ส่งอัตโนมัติ)
 *
 * กันส่งซ้ำเมื่อเปิดหลายเครื่อง: จองเวรใน ERRPT_NTF_SENT = "<รหัสเวร>:<รหัสเครื่อง>:c:<เวลา>"
 * รอสักครู่แล้วอ่านกลับ — เครื่องที่จองได้เป็นเครื่องสุดท้ายเท่านั้นที่ส่ง แล้วเปลี่ยนเป็น ":ok:" เมื่อส่งสำเร็จ
 * ส่งไม่สำเร็จ → คืนค่าเดิมเพื่อให้ลองใหม่รอบถัดไป; การจองที่ค้างเกิน 10 นาทีให้เครื่องอื่นส่งแทน
 */
export async function runAutoNotify(
  ds: ErDataSource,
  cfg: NotifyConfig,
  store: NotifyStore,
  opts: { now?: Date; settleMs?: number; attempts?: Map<string, number>; maxAttempts?: number } = {},
): Promise<NotifyLogEntry | null> {
  if (!cfg.auto || cfg.mode === "off" || ds.info.mode === "demo") return null;
  const due = dueShift(opts.now ?? new Date(), cfg.delayMin);
  if (!due) return null;
  const code = shiftCode(due);
  const attempts = opts.attempts ?? new Map<string, number>();
  if ((attempts.get(code) ?? 0) >= (opts.maxAttempts ?? 3)) return null;

  const before = await store.getSent();
  const nowMin = Math.floor((opts.now ?? new Date()).getTime() / 60000);
  const prev = parseSent(before);
  if (prev.code > code) return null;
  if (prev.code === code && (prev.done || nowMin - prev.at < CLAIM_TTL_MIN)) return null;
  const id = Math.random().toString(36).slice(2, 6);
  const claim = `${code}:${id}:c:${nowMin}`;
  await store.setSent(claim);
  await sleep(opts.settleMs ?? 2500);
  if ((await store.getSent()) !== claim) return null;

  attempts.set(code, (attempts.get(code) ?? 0) + 1);
  let entry: NotifyLogEntry;
  try {
    const report = await collectShiftReport(ds, due);
    const res = await sendNotify(cfg, buildOutgoing(report, cfg.format, cfg.link));
    entry = { at: new Date().toISOString(), shift: reportHeadline(report), ok: res.ok, auto: true, detail: res.detail };
  } catch (e) {
    entry = { at: new Date().toISOString(), shift: code, ok: false, auto: true, detail: e instanceof Error ? e.message : String(e) };
  }
  await store.setSent(entry.ok ? `${code}:${id}:ok:${nowMin}` : before).catch(() => undefined);
  addNotifyLog(entry);
  return entry;
}
