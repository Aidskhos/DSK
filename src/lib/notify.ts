import { thaiDate } from "./report";
import { SHIFT_INFO, currentShift, stepShift, type ShiftRef } from "./shift";
import type { ShiftReport } from "./shiftReport";
import type { HosVars } from "./staffStore";

/**
 * แจ้งสรุปรายเวรผ่าน MOPH Notify (หมอพร้อม / MOPH Alert → LINE)
 *
 * ส่งได้ 2 แบบ
 * - "relay"  (แนะนำ): ส่งผ่านตัวกลาง เช่น Cloudflare Worker ใน relay/ — client-key / secret-key
 *            เก็บเป็น secret ที่ตัวกลาง ไม่อยู่ในเบราว์เซอร์และไม่อยู่ในฐานข้อมูล
 * - "direct": เรียก MOPH Notify จากเบราว์เซอร์โดยตรง — คีย์เก็บเฉพาะในเบราว์เซอร์เครื่องนี้
 *            (MOPH Notify อนุญาต CORS จากทุกโดเมน และตอบ HTTP 200 พร้อม {"status":401} เมื่อคีย์ผิด)
 *
 * ข้อความมีเฉพาะตัวเลขรวมของเวร ไม่มีชื่อ, HN หรือข้อมูลระบุตัวผู้ป่วย
 */

export const MOPH_NOTIFY_URL = "https://morpromt2f.moph.go.th/api/notify/send?messages=yes";

export type NotifyMode = "off" | "relay" | "direct";
export type NotifyFormat = "flex" | "text";

export interface NotifyConfig {
  mode: NotifyMode;
  /** URL ของตัวกลาง (mode relay) */
  url: string;
  /** รหัสที่ตัวกลางใช้ตรวจว่าเป็นคำขอจากแอปนี้ (ไม่ใช่คีย์ MOPH) */
  token: string;
  format: NotifyFormat;
  /** ส่งอัตโนมัติเมื่อจบเวร */
  auto: boolean;
  /** ส่งหลังจบเวรกี่นาที (รอให้บันทึกข้อมูลเวรครบ) */
  delayMin: number;
}

export const DEFAULT_NOTIFY: NotifyConfig = { mode: "off", url: "", token: "", format: "flex", auto: false, delayMin: 15 };

export interface DirectKeys {
  clientKey: string;
  secretKey: string;
}

/* ---------------- browser-only values ---------------- */

const KEYS_LS = "er-report.notify.keys";
const AUTO_HOST_LS = "er-report.notify.auto-host";
const LOG_LS = "er-report.notify.log";

function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage blocked */
  }
}

/** คีย์ MOPH สำหรับส่งตรง — เก็บเฉพาะในเบราว์เซอร์นี้ ไม่เขียนลงฐานข้อมูล */
export function getDirectKeys(): DirectKeys {
  try {
    const v = JSON.parse(lsGet(KEYS_LS) ?? "{}");
    return { clientKey: String(v.clientKey ?? ""), secretKey: String(v.secretKey ?? "") };
  } catch {
    return { clientKey: "", secretKey: "" };
  }
}
export function setDirectKeys(k: DirectKeys | null) {
  lsSet(KEYS_LS, k && (k.clientKey || k.secretKey) ? JSON.stringify(k) : null);
}

/** เครื่องนี้เป็นเครื่องที่ส่งอัตโนมัติหรือไม่ (เลือกเพียง 1–2 เครื่องที่เปิดหน้ารายงานค้างไว้) */
export const isAutoHost = () => lsGet(AUTO_HOST_LS) === "1";
export const setAutoHost = (v: boolean) => lsSet(AUTO_HOST_LS, v ? "1" : null);

export interface NotifyLogEntry {
  at: string;
  shift: string;
  ok: boolean;
  auto: boolean;
  detail: string;
}
export function getNotifyLog(): NotifyLogEntry[] {
  try {
    const v = JSON.parse(lsGet(LOG_LS) ?? "[]");
    return Array.isArray(v) ? v.slice(0, 30) : [];
  } catch {
    return [];
  }
}
export function addNotifyLog(e: NotifyLogEntry) {
  lsSet(LOG_LS, JSON.stringify([e, ...getNotifyLog()].slice(0, 30)));
}

/* ---------------- shared config (sys_var) ---------------- */

export const NOTIFY_CFG_VAR = "ERRPT_NTF_CFG";
export const NOTIFY_URL_VAR = "ERRPT_NTF_URL";
export const NOTIFY_TOKEN_VAR = "ERRPT_NTF_TOK";
export const NOTIFY_SENT_VAR = "ERRPT_NTF_SENT";

const MODES: NotifyMode[] = ["off", "relay", "direct"];

/** "1|relay|flex|1|15" */
export function encodeNotifyCfg(c: NotifyConfig): string {
  return ["1", c.mode, c.format, c.auto ? "1" : "0", String(c.delayMin)].join("|");
}

export function decodeNotifyCfg(v: string, url = "", token = ""): NotifyConfig {
  const p = (v ?? "").split("|");
  if (p[0] !== "1") return { ...DEFAULT_NOTIFY, url, token };
  const delay = Number(p[4]);
  return {
    mode: MODES.includes(p[1] as NotifyMode) ? (p[1] as NotifyMode) : "off",
    format: p[2] === "text" ? "text" : "flex",
    auto: p[3] === "1",
    delayMin: Number.isInteger(delay) && delay >= 0 && delay <= 240 ? delay : DEFAULT_NOTIFY.delayMin,
    url,
    token,
  };
}

export interface NotifyStore {
  kind: "hosxp" | "local";
  where: string;
  load(): Promise<NotifyConfig>;
  save(c: NotifyConfig): Promise<void>;
  /** เวรล่าสุดที่ส่งอัตโนมัติแล้ว เช่น "202612191:ab12" */
  getSent(): Promise<string>;
  setSent(v: string): Promise<void>;
}

export class HosxpNotifyStore implements NotifyStore {
  kind = "hosxp" as const;
  where = "ฐานข้อมูล HOSxP (sys_var) — ทุกเครื่องใช้ค่าเดียวกัน";
  constructor(private vars: HosVars) {}
  async load() {
    const [cfg, url, token] = await Promise.all([
      this.vars.get(NOTIFY_CFG_VAR),
      this.vars.get(NOTIFY_URL_VAR),
      this.vars.get(NOTIFY_TOKEN_VAR),
    ]);
    return decodeNotifyCfg(cfg, url, token);
  }
  async save(c: NotifyConfig) {
    for (const [name, value] of [
      [NOTIFY_CFG_VAR, encodeNotifyCfg(c)],
      [NOTIFY_URL_VAR, c.url.trim()],
      [NOTIFY_TOKEN_VAR, c.token.trim()],
    ] as const) {
      if ((await this.vars.get(name)) === value) continue;
      await this.vars.set(name, value);
      const got = await this.vars.get(name);
      if (got !== value) throw new Error(`บันทึก ${name} แล้วอ่านกลับไม่ตรงกัน — ฐานข้อมูลอาจตัดความยาว`);
    }
  }
  getSent() {
    return this.vars.get(NOTIFY_SENT_VAR);
  }
  setSent(v: string) {
    return this.vars.set(NOTIFY_SENT_VAR, v);
  }
}

export class LocalNotifyStore implements NotifyStore {
  kind = "local" as const;
  constructor(public where = "เบราว์เซอร์เครื่องนี้") {}
  async load() {
    try {
      return { ...DEFAULT_NOTIFY, ...JSON.parse(lsGet("er-report.notify.cfg") ?? "{}") } as NotifyConfig;
    } catch {
      return { ...DEFAULT_NOTIFY };
    }
  }
  async save(c: NotifyConfig) {
    lsSet("er-report.notify.cfg", JSON.stringify(c));
  }
  async getSent() {
    return lsGet("er-report.notify.sent") ?? "";
  }
  async setSent(v: string) {
    lsSet("er-report.notify.sent", v);
  }
}

/* ---------------- messages ---------------- */

const TRIAGE_COLOR: Record<string, { bg: string; fg: string; dot: string }> = {
  "1": { bg: "#DC3C3D", fg: "#FFFFFF", dot: "🔴" },
  "2": { bg: "#F18A59", fg: "#FFFFFF", dot: "🟠" },
  "3": { bg: "#FBB315", fg: "#1E293B", dot: "🟡" },
  "4": { bg: "#0AAC23", fg: "#FFFFFF", dot: "🟢" },
  "5": { bg: "#F1F5F9", fg: "#1E293B", dot: "⚪" },
  "?": { bg: "#E2E8F0", fg: "#475569", dot: "▫️" },
};

const pctText = (n: number, d: number) => (d > 0 ? `${Math.round((n * 100) / d)}%` : "-");
const timeText = (d: Date) => d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) + " น.";

export function reportHeadline(r: ShiftReport): string {
  return `สรุป${SHIFT_INFO[r.ref.shift].name} ${thaiDate(r.ref.date)}`;
}

export interface ReportLine {
  icon: string;
  label: string;
  value: string;
  /** เน้นสีเตือน */
  warn?: boolean;
}

/** บรรทัดรายละเอียด (ใช้ร่วมกันทั้งข้อความธรรมดา, Flex และตัวอย่างบนหน้าจอ) */
export function reportLines(r: ShiftReport): ReportLine[] {
  const out: ReportLine[] = [
    { icon: "🏨", label: "Admit", value: `${r.admit} ราย` },
    { icon: "🚑", label: "ส่งต่อ (Refer out)", value: `${r.referOut} ราย` },
    { icon: "📥", label: "รับส่งต่อ (Refer in)", value: `${r.referIn} ราย` },
    { icon: "⚫", label: "เสียชีวิต", value: `${r.death} ราย`, warn: r.death > 0 },
    { icon: "⏳", label: "ยังไม่จำหน่าย", value: `${r.pending} ราย`, warn: r.pending > 0 },
  ];
  if (r.ems !== null) out.push({ icon: "🚨", label: "ออก EMS", value: `${r.ems} ครั้ง` });
  if (r.wait) {
    if (r.wait.measured > 0)
      out.push({
        icon: "⏱",
        label: "พบแพทย์ตามเกณฑ์",
        value: `${r.wait.met}/${r.wait.measured} (${pctText(r.wait.met, r.wait.measured)})`,
        warn: r.wait.met < r.wait.measured,
      });
    if (r.wait.criticalOver > 0)
      out.push({ icon: "⚠️", label: "ระดับ 1–2 พบแพทย์เกินเกณฑ์", value: `${r.wait.criticalOver} ราย`, warn: true });
    if (r.wait.triageMeasured > 0)
      out.push({
        icon: "🩺",
        label: "คัดกรองภายใน 4 นาที",
        value: `${r.wait.triageMet}/${r.wait.triageMeasured} (${pctText(r.wait.triageMet, r.wait.triageMeasured)})`,
      });
  }
  if (r.staff) {
    const st = r.staff;
    out.push({ icon: "👩‍⚕️", label: `อัตรากำลัง${st.recorded ? "" : " (จำนวนปกติ)"}`, value: `RN ${st.rn} · PN ${st.pn} · NA ${st.na}` });
    out.push({
      icon: "📈",
      label: "Productivity",
      value:
        st.productivity === null
          ? st.statusLabel
          : `${Math.round(st.productivity)}% · ${st.statusLabel}` +
            (st.lostHours > 0 && st.productivityBase !== null ? ` (ก่อนหักส่งต่อ ${Math.round(st.productivityBase)}%)` : ""),
      warn: st.status === "high" || st.status === "nostaff",
    });
  }
  return out;
}

export function textMessage(r: ShiftReport): string {
  const lv = ["1", "2", "3", "4", "5"].map((k) => `${TRIAGE_COLOR[k].dot}${r.byLevel[k]}`).join(" ");
  const lines = [
    `📋 ${reportHeadline(r)}`,
    `${SHIFT_INFO[r.ref.shift].time} น. · ${r.hospitalName}`,
    ...(r.partial ? [`(ข้อมูลระหว่างเวร ณ ${timeText(r.generatedAt)})`] : []),
    "",
    `👥 ผู้ป่วย ${r.patients} ราย`,
    `${lv}${r.byLevel["?"] ? ` · ไม่ระบุ ${r.byLevel["?"]}` : ""}`,
    ...reportLines(r).map((l) => `${l.icon} ${l.label}: ${l.value}`),
    "",
    `ส่งโดย ${r.sender} · ${timeText(r.generatedAt)}`,
  ];
  return lines.join("\n");
}

type Flex = Record<string, unknown>;
const txt = (text: string, extra: Flex = {}): Flex => ({ type: "text", text: text || " ", wrap: true, ...extra });

export function flexMessage(r: ShiftReport): Flex {
  const levels = ["1", "2", "3", "4", "5", "?"]
    .filter((k) => k !== "?" || r.byLevel["?"] > 0)
    .map((k) => ({
      type: "box",
      layout: "vertical",
      flex: 1,
      backgroundColor: TRIAGE_COLOR[k].bg,
      cornerRadius: "8px",
      paddingAll: "6px",
      ...(k === "5" ? { borderColor: "#94A3B8", borderWidth: "1px" } : {}),
      contents: [
        txt(String(r.byLevel[k]), { size: "lg", weight: "bold", align: "center", color: TRIAGE_COLOR[k].fg }),
        txt(k === "?" ? "ไม่ระบุ" : `ระดับ ${k}`, { size: "xxs", align: "center", color: TRIAGE_COLOR[k].fg }),
      ],
    }));
  const rows = reportLines(r).map((l) => ({
    type: "box",
    layout: "horizontal",
    spacing: "sm",
    contents: [
      txt(`${l.icon} ${l.label}`, { size: "sm", color: "#475569", flex: 5 }),
      txt(l.value, { size: "sm", align: "end", flex: 5, weight: "bold", color: l.warn ? "#BF1A62" : "#1E293B" }),
    ],
  }));
  return {
    type: "flex",
    altText: `${reportHeadline(r)} · ผู้ป่วย ${r.patients} ราย`.slice(0, 390),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#A3114F",
        paddingAll: "16px",
        contents: [
          txt(`📋 ${reportHeadline(r)}`, { color: "#FFFFFF", weight: "bold", size: "md" }),
          txt(`${SHIFT_INFO[r.ref.shift].time} น. · ${r.hospitalName}`, { color: "#FBCB3B", size: "xs" }),
          ...(r.partial ? [txt(`ข้อมูลระหว่างเวร ณ ${timeText(r.generatedAt)}`, { color: "#FCE7F2", size: "xxs" })] : []),
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        spacing: "md",
        contents: [
          {
            type: "box",
            layout: "baseline",
            contents: [
              txt("ผู้ป่วยในเวร", { size: "sm", color: "#64748B", flex: 0 }),
              txt(`${r.patients}`, { size: "3xl", weight: "bold", color: "#BF1A62", align: "end" }),
              txt("ราย", { size: "sm", color: "#64748B", flex: 0, margin: "sm" }),
            ],
          },
          { type: "box", layout: "horizontal", spacing: "xs", contents: levels },
          { type: "separator", margin: "md" },
          { type: "box", layout: "vertical", spacing: "sm", margin: "md", contents: rows },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        contents: [txt(`ส่งโดย ${r.sender} · ${timeText(r.generatedAt)} · รายงาน ER`, { size: "xxs", color: "#94A3B8", align: "center" })],
      },
    },
  };
}

export function buildMessages(r: ShiftReport, format: NotifyFormat): Flex[] {
  return format === "flex" ? [flexMessage(r)] : [{ type: "text", text: textMessage(r) }];
}

/* ---------------- send ---------------- */

export interface SendResult {
  ok: boolean;
  detail: string;
}

export function notifyReady(c: NotifyConfig, keys: DirectKeys = getDirectKeys()): string | null {
  if (c.mode === "off") return "ยังไม่ได้เปิดใช้การแจ้งเตือน";
  if (c.mode === "relay" && !/^(https:\/\/\S+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?)$/i.test(c.url.trim())) return "ยังไม่ได้ตั้ง URL ของตัวกลาง (ต้องเป็น https://)";
  if (c.mode === "direct" && (!keys.clientKey || !keys.secretKey)) return "ยังไม่ได้กรอก client-key / secret-key ในเครื่องนี้";
  return null;
}

export async function sendNotify(c: NotifyConfig, messages: Flex[], keys: DirectKeys = getDirectKeys()): Promise<SendResult> {
  const notReady = notifyReady(c, keys);
  if (notReady) return { ok: false, detail: notReady };
  const url = c.mode === "relay" ? c.url.trim() : MOPH_NOTIFY_URL;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (c.mode === "relay") {
    if (c.token) headers["x-relay-token"] = c.token.trim();
  } else {
    headers["client-key"] = keys.clientKey.trim();
    headers["secret-key"] = keys.secretKey.trim();
  }
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers, body: JSON.stringify({ messages }) });
  } catch {
    return {
      ok: false,
      detail:
        c.mode === "direct"
          ? "ติดต่อ MOPH Notify ไม่ได้ (เครือข่าย/ไฟร์วอลล์ของโรงพยาบาล หรือถูกบล็อก CORS) — ลองใหม่ หรือใช้แบบผ่านตัวกลาง"
          : "ติดต่อตัวกลางไม่ได้ — ตรวจ URL และการตั้งค่า ALLOWED_ORIGINS ของตัวกลาง",
    };
  }
  const body = await res.text().catch(() => "");
  let msg = body.slice(0, 200);
  let apiStatus: number | null = null;
  try {
    const j = JSON.parse(body);
    if (j && typeof j === "object") {
      msg = String(j.message ?? j.Message ?? j.error ?? msg);
      if (typeof j.status === "number") apiStatus = j.status;
    }
  } catch {
    /* not json */
  }
  const ok = res.ok && (apiStatus === null || (apiStatus >= 200 && apiStatus < 300));
  return { ok, detail: ok ? `ส่งสำเร็จ${msg ? ` (${msg})` : ""}` : `ส่งไม่สำเร็จ HTTP ${res.status}${apiStatus ? `/${apiStatus}` : ""}: ${msg || res.statusText}` };
}

/* ---------------- auto send ---------------- */

const SHIFT_NUM: Record<string, string> = { night: "1", morning: "2", afternoon: "3" };

/** รหัสเวรที่เรียงลำดับได้ เช่น 2026-12-19 เวรดึก → "202612191" */
export const shiftCode = (ref: ShiftRef) => ref.date.replace(/-/g, "") + SHIFT_NUM[ref.shift];

/**
 * เวรที่ถึงเวลาส่งอัตโนมัติ: เวรที่เพิ่งจบ เมื่อพ้นเวลาจบมาแล้ว delayMin นาที
 * (ส่งเฉพาะเวรล่าสุด — ไม่ย้อนส่งเวรเก่าที่ตกค้าง)
 */
export function dueShift(now: Date, delayMin: number): ShiftRef | null {
  const cur = currentShift(now);
  const minsIntoShift = (now.getHours() - SHIFT_INFO[cur.shift].start) * 60 + now.getMinutes();
  if (minsIntoShift < delayMin) return null;
  return stepShift(cur, -1);
}
