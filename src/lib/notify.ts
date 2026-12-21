import { thaiDate } from "./report";
import { SHIFT_INFO, currentShift, stepShift, type ShiftRef } from "./shift";
import type { ShiftReport } from "./shiftReport";
import type { HosVars } from "./staffStore";

/**
 * แจ้งสรุปรายเวรผ่าน 2 ช่องทาง (ตามเอกสาร API ของ MOPH)
 *
 * - MOPH Notify (API Document MOPH Notify): ส่งเข้า "กลุ่ม LINE" ของหน่วยงาน
 *     POST https://morpromt2f.moph.go.th/api/notify/send   body { messages: [LINE message] }
 *     คีย์จาก CMS MOPH Notify › เมนูหน่วยบริการ
 * - MOPH Alert (API Alert Free Form JSON 3.1): ส่งถึง "รายบุคคล" ใน LINE OA หมอพร้อม ตามเลขบัตรประชาชน
 *     POST https://morpromt2c.moph.go.th/alert/v3.1/messages
 *     body { cid: [...], messages: [...] (≤ 5 bubbles), message_title, message_html, message_text, message_type: "HPT" }
 *     คีย์จาก CMS MOPH ALERTING
 * ทั้งสองตอบ { message, message_code } — 200 = สำเร็จ, 401 = คีย์ผิด/ข้อความผิด/ไม่มี cid
 *
 * วิธีส่ง
 * - "relay"  (แนะนำ): ผ่านตัวกลาง relay/worker.js — คีย์ทั้งหมดและเลขบัตรผู้รับ Alert เก็บเป็น secret ที่ตัวกลาง
 * - "direct": เรียกจากเบราว์เซอร์โดยตรง — ได้เฉพาะ MOPH Notify (คีย์เก็บในเบราว์เซอร์เครื่องนี้)
 *   MOPH Alert ส่งจากเบราว์เซอร์ไม่ได้: CORS preflight ของ morpromt2c ไม่อนุญาต header client-key / secret-key
 *   (ตรวจกับเซิร์ฟเวอร์จริง 19 ธ.ค. 2569) — ต้องใช้ตัวกลาง
 * คีย์และเลขบัตรประชาชนไม่ถูกเขียนลงฐานข้อมูล HOSxP
 *
 * ข้อความมีเฉพาะตัวเลขรวมของเวร ไม่มีชื่อ, HN หรือข้อมูลระบุตัวผู้ป่วย
 */

export const MOPH_NOTIFY_URL = "https://morpromt2f.moph.go.th/api/notify/send";
export const MOPH_ALERT_URL = "https://morpromt2c.moph.go.th/alert/v3.1/messages";

export type Channel = "notify" | "alert";
export const CHANNELS: Channel[] = ["notify", "alert"];
export const CHANNEL_LABEL: Record<Channel, string> = {
  notify: "MOPH Notify",
  alert: "MOPH Alert",
};

export type NotifyMode = "off" | "relay" | "direct";
export type NotifyFormat = "flex" | "text" | "both";
export const FORMATS: NotifyFormat[] = ["flex", "text", "both"];
export const FORMAT_LABEL: Record<NotifyFormat, string> = {
  flex: "การ์ดสี (Flex) อย่างเดียว",
  text: "ข้อความธรรมดาอย่างเดียว",
  both: "ทั้งการ์ดสีและข้อความ",
};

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
  /** ช่องทางที่ส่ง: กลุ่ม LINE (Notify) และ/หรือรายบุคคลในหมอพร้อม (Alert) */
  channels: Record<Channel, boolean>;
  /** ลิงก์หน้ารายงาน ER สำหรับปุ่ม "เปิดหน้ารายงาน ER" บนการ์ด (ว่าง = ไม่มีปุ่ม) */
  link: string;
}

export const DEFAULT_NOTIFY: NotifyConfig = {
  mode: "off",
  url: "",
  token: "",
  format: "flex",
  auto: false,
  delayMin: 15,
  channels: { notify: true, alert: false },
  link: "",
};

/* ---------------- ลิงก์เปิดหน้ารายงาน ---------------- */

/** พารามิเตอร์ใน URL ที่บอกให้หน้ารายงานเปิดเวรที่ส่งมา เช่น ?shift=2026-12-18.morning */
export const SHIFT_PARAM = "shift";

export const validLink = (u: string) => /^https:\/\/[^\s"'<>]+$/i.test(u.trim());

/** ลิงก์ของเวรนั้น ๆ (null = ไม่ได้ตั้งลิงก์ หรือลิงก์ไม่ถูกต้อง) */
export function shiftLink(base: string, ref: ShiftRef): string | null {
  if (!validLink(base)) return null;
  try {
    const u = new URL(base.trim());
    u.searchParams.set(SHIFT_PARAM, `${ref.date}.${ref.shift}`);
    return u.toString();
  } catch {
    return null;
  }
}

/** อ่านเวรจาก URL ของหน้ารายงาน (ใช้ตอนเปิดจากปุ่มบนการ์ด) */
export function shiftFromSearch(search: string): ShiftRef | null {
  const v = new URLSearchParams(search).get(SHIFT_PARAM);
  const m = v?.match(/^(\d{4}-\d{2}-\d{2})\.(night|morning|afternoon)$/);
  return m ? { date: m[1], shift: m[2] as ShiftRef["shift"] } : null;
}

/** คีย์ MOPH Notify สำหรับส่งตรงจากเบราว์เซอร์ — เก็บเฉพาะในเครื่องนี้ */
export interface DirectKeys {
  clientKey: string;
  secretKey: string;
}

export const EMPTY_KEYS: DirectKeys = { clientKey: "", secretKey: "" };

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
    const str = (x: unknown) => (typeof x === "string" ? x : "");
    return { clientKey: str(v.clientKey), secretKey: str(v.secretKey) };
  } catch {
    return { ...EMPTY_KEYS };
  }
}
export function setDirectKeys(k: DirectKeys | null) {
  lsSet(KEYS_LS, k && (k.clientKey || k.secretKey) ? JSON.stringify({ clientKey: k.clientKey, secretKey: k.secretKey }) : null);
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
export const NOTIFY_LINK_VAR = "ERRPT_NTF_LINK";

const MODES: NotifyMode[] = ["off", "relay", "direct"];

/** "2|relay|flex|1|15|na"  (ช่องทาง: n = Notify, a = Alert) — รูปแบบ "1|…" (ก่อนมี Alert) ยังอ่านได้ */
export function encodeNotifyCfg(c: NotifyConfig): string {
  const ch = (c.channels.notify ? "n" : "") + (c.channels.alert ? "a" : "");
  return ["2", c.mode, c.format, c.auto ? "1" : "0", String(c.delayMin), ch || "-"].join("|");
}

export function decodeNotifyCfg(v: string, url = "", token = "", link = ""): NotifyConfig {
  const p = (v ?? "").split("|");
  if (p[0] !== "1" && p[0] !== "2") return { ...DEFAULT_NOTIFY, url, token, link };
  const delay = Number(p[4]);
  const ch = p[0] === "1" ? "n" : (p[5] ?? "");
  return {
    mode: MODES.includes(p[1] as NotifyMode) ? (p[1] as NotifyMode) : "off",
    format: FORMATS.includes(p[2] as NotifyFormat) ? (p[2] as NotifyFormat) : "flex",
    auto: p[3] === "1",
    delayMin: Number.isInteger(delay) && delay >= 0 && delay <= 240 ? delay : DEFAULT_NOTIFY.delayMin,
    url,
    token,
    channels: { notify: ch.includes("n"), alert: ch.includes("a") },
    link,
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
    const [cfg, url, token, link] = await Promise.all([
      this.vars.get(NOTIFY_CFG_VAR),
      this.vars.get(NOTIFY_URL_VAR),
      this.vars.get(NOTIFY_TOKEN_VAR),
      this.vars.get(NOTIFY_LINK_VAR),
    ]);
    return decodeNotifyCfg(cfg, url, token, link);
  }
  async save(c: NotifyConfig) {
    for (const [name, value] of [
      [NOTIFY_CFG_VAR, encodeNotifyCfg(c)],
      [NOTIFY_URL_VAR, c.url.trim()],
      [NOTIFY_TOKEN_VAR, c.token.trim()],
      [NOTIFY_LINK_VAR, c.link.trim()],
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
      const v = JSON.parse(lsGet("er-report.notify.cfg") ?? "{}");
      return { ...DEFAULT_NOTIFY, ...v, channels: { ...DEFAULT_NOTIFY.channels, ...(v.channels ?? {}) } } as NotifyConfig;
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

export function textMessage(r: ShiftReport, link: string | null = null): string {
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
    ...(link ? [`🔗 เปิดหน้ารายงาน ER: ${link}`] : []),
    `ส่งโดย ${r.sender} · ${timeText(r.generatedAt)}`,
  ];
  return lines.join("\n");
}

type Flex = Record<string, unknown>;
const txt = (text: string, extra: Flex = {}): Flex => ({ type: "text", text: text || " ", wrap: true, ...extra });

/** โลโก้บนหัวการ์ด — LINE ต้องใช้รูปจาก URL สาธารณะ (https, PNG/JPEG) */
export const FLEX_LOGO_URL = "https://erpdsk.ai-dskhos.workers.dev/Assets/dsk-logo-square.png";

/** สีหัวการ์ด: ไล่จากแดงเลือดหมูไปแดงส้ม (โทนเดียวกับการ์ดแจ้งเตือนของระบบ ERP) */
export const FLEX_HEADER = { start: "#7F1D3A", center: "#9E2236", end: "#C2452D", title: "#FFF4D6", sub: "#FBD5DD" };

const circle = (size: number, pos: Flex): Flex => ({
  type: "box",
  layout: "vertical",
  position: "absolute",
  width: `${size}px`,
  height: `${size}px`,
  cornerRadius: `${size / 2}px`,
  backgroundColor: "#FFFFFF14",
  contents: [],
  ...pos,
});

/** หัวการ์ด: พื้นไล่สี + วงกลมตกแต่ง, โลโก้, ชื่อหน่วยงาน, ป้ายวันที่ และหัวข้อตัวใหญ่ */
function flexHeader(r: ShiftReport): Flex {
  const h = FLEX_HEADER;
  return {
    type: "box",
    layout: "vertical",
    paddingAll: "18px",
    paddingBottom: "20px",
    background: { type: "linearGradient", angle: "135deg", startColor: h.start, centerColor: h.center, endColor: h.end },
    contents: [
      circle(170, { offsetTop: "-70px", offsetEnd: "-50px" }),
      circle(130, { offsetBottom: "-80px", offsetStart: "150px" }),
      {
        type: "box",
        layout: "horizontal",
        spacing: "md",
        contents: [
          {
            type: "box",
            layout: "vertical",
            width: "52px",
            height: "52px",
            cornerRadius: "14px",
            backgroundColor: "#FFF6E6",
            paddingAll: "7px",
            flex: 0,
            contents: [{ type: "image", url: FLEX_LOGO_URL, size: "full", aspectMode: "fit", aspectRatio: "1:1" }],
          },
          {
            type: "box",
            layout: "vertical",
            justifyContent: "center",
            contents: [
              txt(`ER ${r.hospitalName}`, { color: "#FFFFFF", weight: "bold", size: "md", wrap: false, adjustMode: "shrink-to-fit" }),
              txt("ระบบรายงานห้องฉุกเฉิน", { color: h.sub, size: "xs", wrap: false }),
            ],
          },
        ],
      },
      {
        type: "box",
        layout: "vertical",
        position: "absolute",
        offsetTop: "12px",
        offsetEnd: "12px",
        paddingStart: "10px",
        paddingEnd: "10px",
        paddingTop: "3px",
        paddingBottom: "3px",
        cornerRadius: "12px",
        backgroundColor: "#FFFFFF2E",
        borderColor: "#FFFFFF66",
        borderWidth: "1px",
        contents: [txt(thaiDate(r.ref.date), { color: "#FFFFFF", size: "xxs", weight: "bold", wrap: false })],
      },
      txt(`สรุป${SHIFT_INFO[r.ref.shift].name}`, { color: h.title, weight: "bold", size: "xl", margin: "lg" }),
      txt(
        `${SHIFT_INFO[r.ref.shift].time} น.` + (r.partial ? ` · ข้อมูลระหว่างเวร ณ ${timeText(r.generatedAt)}` : ""),
        { color: h.sub, size: "xs" },
      ),
    ],
  };
}

/** สีปุ่มบนการ์ด (ชมพูเข้มแบบปุ่ม "เปิดในระบบ ERP") */
export const FLEX_BUTTON_COLOR = "#B02A5B";

export function flexMessage(r: ShiftReport, link: string | null = null): Flex {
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
      header: flexHeader(r),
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
        spacing: "md",
        contents: [
          txt(`ส่งโดย ${r.sender} · ${timeText(r.generatedAt)} · รายงาน ER`, { size: "xxs", color: "#94A3B8", align: "center" }),
          ...(link
            ? [
                {
                  type: "button",
                  style: "primary",
                  color: FLEX_BUTTON_COLOR,
                  height: "md",
                  action: { type: "uri", label: "เปิดหน้ารายงาน ER", uri: link },
                },
              ]
            : []),
        ],
      },
    },
  };
}

export function buildMessages(r: ShiftReport, format: NotifyFormat, link: string | null = null): Flex[] {
  const out: Flex[] = [];
  if (format !== "text") out.push(flexMessage(r, link));
  if (format !== "flex") out.push({ type: "text", text: textMessage(r, link) });
  return out;
}

/* ---------------- MOPH Alert (หมอพร้อม) ---------------- */

export interface AlertExtras {
  /** หัวข้อตอนแจ้งเตือน */
  message_title: string;
  /** ชื่อรายการในกล่องข้อความ */
  message_text: string;
  /** เนื้อหาในกล่องข้อความ (HTML) */
  message_html: string;
  message_type: "HPT";
}

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function alertExtras(r: ShiftReport, link: string | null = null): AlertExtras {
  const lv = ["1", "2", "3", "4", "5"].map((k) => `ระดับ ${k}: ${r.byLevel[k]}`).join(" · ");
  const rows = reportLines(r).map((l) => `${escHtml(l.label)}: <strong>${escHtml(l.value)}</strong>`);
  const html =
    `<div><strong>${escHtml(reportHeadline(r))}</strong><br>` +
    `${escHtml(`${SHIFT_INFO[r.ref.shift].time} น. · ${r.hospitalName}`)}<br>` +
    (r.partial ? `${escHtml(`(ข้อมูลระหว่างเวร ณ ${timeText(r.generatedAt)})`)}<br>` : "") +
    `<br>ผู้ป่วย <strong>${r.patients}</strong> ราย<br>${escHtml(lv)}${r.byLevel["?"] ? ` · ไม่ระบุ: ${r.byLevel["?"]}` : ""}<br><br>` +
    rows.join("<br>") +
    (link ? `<br><br><a href="${escHtml(link)}">เปิดหน้ารายงาน ER</a>` : "") +
    `<br><br><small>ส่งโดย ${escHtml(r.sender)} · ${escHtml(timeText(r.generatedAt))} · รายงาน ER</small></div>`;
  return {
    message_title: `ER ${r.hospitalName}: ${reportHeadline(r)}`.slice(0, 100),
    message_text: `${reportHeadline(r)} · ผู้ป่วย ${r.patients} ราย`.slice(0, 100),
    message_html: html,
    message_type: "HPT",
  };
}

/** สิ่งที่จะส่งในหนึ่งครั้ง: LINE messages (ทั้งสองช่องทาง) + ส่วนเสริมของ Alert */
export interface Outgoing {
  messages: Flex[];
  alert: AlertExtras;
}

/** link = ลิงก์หน้ารายงานจากค่าตั้ง (ระบบเติมเวรที่ส่งต่อท้ายให้) */
export function buildOutgoing(r: ShiftReport, format: NotifyFormat, link = ""): Outgoing {
  const l = shiftLink(link, r.ref);
  return { messages: buildMessages(r, format, l), alert: alertExtras(r, l) };
}

export function testOutgoing(hospital: string, now = new Date()): Outgoing {
  const when = now.toLocaleString("th-TH");
  const text = `✅ ทดสอบการแจ้งเตือนจากระบบรายงานห้องฉุกเฉิน\n${hospital} · ${when}`;
  return {
    messages: [{ type: "text", text }],
    alert: {
      message_title: `ER ${hospital}: ทดสอบการแจ้งเตือน`.slice(0, 100),
      message_text: "ทดสอบการแจ้งเตือนจากระบบรายงาน ER",
      message_html: `<div><strong>ทดสอบการแจ้งเตือนจากระบบรายงานห้องฉุกเฉิน</strong><br>${escHtml(hospital)} · ${escHtml(when)}</div>`,
      message_type: "HPT",
    },
  };
}

/* ---------------- send ---------------- */

export interface SendResult {
  ok: boolean;
  detail: string;
}

export interface SendAllResult extends SendResult {
  results: Partial<Record<Channel, SendResult>>;
}

const URL_OK = /^(https:\/\/\S+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?)$/i;

export const activeChannels = (c: NotifyConfig) => CHANNELS.filter((ch) => c.channels[ch]);

export const DIRECT_ALERT_BLOCKED =
  "MOPH Alert ส่งตรงจากเบราว์เซอร์ไม่ได้ (เซิร์ฟเวอร์ MOPH Alert ไม่อนุญาต header client-key/secret-key จากหน้าเว็บ) — ใช้แบบผ่านตัวกลาง";

/** ยังส่งไม่ได้เพราะอะไร (null = พร้อม) */
export function notifyReady(c: NotifyConfig, keys: DirectKeys = getDirectKeys()): string | null {
  if (c.mode === "off") return "ยังไม่ได้เปิดใช้การแจ้งเตือน";
  if (activeChannels(c).length === 0) return "ยังไม่ได้เลือกช่องทาง (MOPH Notify / MOPH Alert)";
  if (c.mode === "relay") return URL_OK.test(c.url.trim()) ? null : "ยังไม่ได้ตั้ง URL ของตัวกลาง (ต้องเป็น https://)";
  if (c.channels.alert) return DIRECT_ALERT_BLOCKED;
  if (!keys.clientKey || !keys.secretKey) return "ยังไม่ได้กรอก client-key / secret-key ของ MOPH Notify ในเครื่องนี้";
  return null;
}

/** URL ตัวกลางของแต่ละช่องทาง: <URL>/notify, <URL>/alert */
export const relayUrl = (base: string, ch: Channel) => `${base.trim().replace(/\/+$/, "")}/${ch}`;

/** อ่านผลตอบกลับ { message, message_code } (บางครั้งเป็น { status }) */
export async function readMophResponse(res: Response): Promise<SendResult> {
  const body = await res.text().catch(() => "");
  let msg = body.slice(0, 200);
  let code: number | null = null;
  try {
    const j = JSON.parse(body);
    if (j && typeof j === "object") {
      msg = String(j.message ?? j.Message ?? j.error ?? msg);
      const c = j.message_code ?? j.status;
      if (typeof c === "number") code = c;
      else if (typeof c === "string" && /^\d+$/.test(c)) code = Number(c);
    }
  } catch {
    /* not json */
  }
  const ok = res.ok && (code === null || (code >= 200 && code < 300));
  return {
    ok,
    detail: ok ? `ส่งสำเร็จ${msg ? ` (${msg})` : ""}` : `ส่งไม่สำเร็จ HTTP ${res.status}${code !== null ? `/${code}` : ""}: ${msg || res.statusText}`,
  };
}

/** ส่งหนึ่งช่องทาง */
export async function sendChannel(c: NotifyConfig, ch: Channel, out: Outgoing, keys: DirectKeys = getDirectKeys()): Promise<SendResult> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  let url: string;
  let body: Record<string, unknown>;
  if (c.mode === "relay") {
    url = relayUrl(c.url, ch);
    if (c.token) headers["x-relay-token"] = c.token.trim();
    // ตัวกลางเติม cid ผู้รับ Alert เอง (ALERT_CIDS) — เลขบัตรไม่ออกจากเบราว์เซอร์
    body = ch === "alert" ? { messages: out.messages, ...out.alert } : { messages: out.messages };
  } else {
    if (ch === "alert") return { ok: false, detail: DIRECT_ALERT_BLOCKED };
    url = MOPH_NOTIFY_URL;
    headers["client-key"] = keys.clientKey.trim();
    headers["secret-key"] = keys.secretKey.trim();
    body = { messages: out.messages };
  }
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  } catch {
    return {
      ok: false,
      detail:
        c.mode === "direct"
          ? `ติดต่อ ${CHANNEL_LABEL[ch]} ไม่ได้ (เครือข่าย/ไฟร์วอลล์ของโรงพยาบาล หรือถูกบล็อก CORS) — ลองใหม่ หรือใช้แบบผ่านตัวกลาง`
          : "ติดต่อตัวกลางไม่ได้ — ตรวจ URL และการตั้งค่า ALLOWED_ORIGINS ของตัวกลาง",
    };
  }
  return readMophResponse(res);
}

/** ส่งทุกช่องทางที่เลือก */
export async function sendNotify(c: NotifyConfig, out: Outgoing, keys: DirectKeys = getDirectKeys()): Promise<SendAllResult> {
  const notReady = notifyReady(c, keys);
  if (notReady) return { ok: false, detail: notReady, results: {} };
  const results: Partial<Record<Channel, SendResult>> = {};
  for (const ch of activeChannels(c)) results[ch] = await sendChannel(c, ch, out, keys);
  const entries = Object.entries(results) as [Channel, SendResult][];
  return {
    ok: entries.every(([, r]) => r.ok),
    detail: entries.map(([ch, r]) => `${CHANNEL_LABEL[ch]}: ${r.detail}`).join(" · "),
    results,
  };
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
