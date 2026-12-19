import { eachDate } from "../lib/report";
import type { DateRange, ErVisit } from "../lib/types";

/**
 * ข้อมูลจำลองสำหรับโหมดสาธิต (?demo=1) เท่านั้น — ไม่ใช่ข้อมูลผู้ป่วยจริง
 * ใช้ pseudo-random แบบกำหนด seed ตามวันที่ เพื่อให้ผลเหมือนเดิมทุกครั้ง
 */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

function pick<T>(r: () => number, items: [T, number][]): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [v, w] of items) {
    x -= w;
    if (x <= 0) return v;
  }
  return items[items.length - 1][0];
}

const TRIAGE: [[string, string], number][] = [
  [["1", "Resuscitation"], 2],
  [["2", "Emergency"], 12],
  [["3", "Urgency"], 30],
  [["4", "Semi-urgency"], 33],
  [["5", "Non-urgency"], 23],
];
const ETYPE: [[string, string], number][] = [
  [["1", "อุบัติเหตุ"], 28],
  [["2", "ฉุกเฉิน"], 47],
  [["3", "ไม่ฉุกเฉิน"], 25],
];
const DCH: [[string, string], number][] = [
  [["1", "กลับบ้าน"], 74],
  [["2", "Admit"], 15],
  [["3", "ส่งต่อ"], 5],
  [["4", "สังเกตอาการ"], 4],
  [["5", "เสียชีวิต"], 1],
  [["6", "ปฏิเสธการรักษา"], 1],
];
const PTTYPE: [[string, string], number][] = [
  [["UC", "บัตรทอง (UCS)"], 62],
  [["SS", "ประกันสังคม"], 14],
  [["OF", "ข้าราชการ"], 11],
  [["LG", "อปท."], 4],
  [["PA", "พ.ร.บ.ผู้ประสบภัยจากรถ"], 6],
  [["CA", "ชำระเงินเอง"], 3],
];
const DX: [[string, string], number][] = [
  [["R10.4", "Other and unspecified abdominal pain"], 9],
  [["J06.9", "Acute upper respiratory infection, unspecified"], 8],
  [["A09.9", "Gastroenteritis and colitis of unspecified origin"], 8],
  [["R50.9", "Fever, unspecified"], 7],
  [["S01.8", "Open wound of other parts of head"], 6],
  [["I10", "Essential (primary) hypertension"], 5],
  [["J45.9", "Asthma, unspecified"], 4],
  [["R51", "Headache"], 4],
  [["S61.9", "Open wound of wrist and hand"], 4],
  [["T78.4", "Allergy, unspecified"], 3],
  [["I21.9", "Acute myocardial infarction, unspecified"], 1],
  [["E11.9", "Type 2 diabetes mellitus without complications"], 3],
  [["N39.0", "Urinary tract infection, site not specified"], 3],
];
// การมาถึงตามชั่วโมง: น้อยตอนดึก มากช่วงเย็น
const HOUR_W = [3, 2, 2, 1, 1, 2, 3, 4, 5, 6, 6, 5, 5, 5, 5, 6, 7, 9, 10, 10, 9, 7, 5, 4];

// ชื่อโรงพยาบาลสมมติ (โหมดสาธิตเท่านั้น)
const REFER_HOSP: [[string, string], number][] = [
  [["90001", "รพ.ศูนย์ประจำจังหวัด (สมมติ)"], 52],
  [["90002", "รพ.มหาวิทยาลัย (สมมติ)"], 23],
  [["90003", "รพ.เฉพาะทางโรคหัวใจ (สมมติ)"], 9],
  [["90004", "รพ.จิตเวช (สมมติ)"], 5],
  [["90005", "รพ.เอกชน (สมมติ)"], 11],
];
const REFER_REASON: [string, number][] = [
  ["เกินศักยภาพ/ต้องการแพทย์เฉพาะทาง", 55],
  ["ต้องการเครื่องมือตรวจพิเศษ", 18],
  ["ไม่มีเตียงรองรับ", 9],
  ["ผู้ป่วย/ญาติต้องการ", 10],
  ["ตามสิทธิการรักษา", 8],
];
const REFER_IN_HOSP: [string, number][] = [
  ["รพ.สต.บ้านใต้ (สมมติ)", 40],
  ["รพ.สต.บ้านเหนือ (สมมติ)", 30],
  ["รพ.ชุมชนข้างเคียง (สมมติ)", 20],
  ["คลินิกเอกชน (สมมติ)", 10],
];

const WAIT_TARGET_DEMO: Record<string, number> = { "1": 0, "2": 10, "3": 30, "4": 60, "5": 120 };

export function generateDemoVisits(range: DateRange, now = new Date()): ErVisit[] {
  const out: ErVisit[] = [];
  let seq = 0;
  for (const date of eachDate(range.from, range.to)) {
    const r = rng(Number(date.replace(/-/g, "")));
    const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
    const n = Math.round(38 + r() * 18 + (dow === 0 || dow === 6 ? 10 : 0));
    for (let i = 0; i < n; i++) {
      seq++;
      const hour = pick(r, HOUR_W.map((w, h) => [h, w] as [number, number]));
      const [tl, tn] = pick(r, TRIAGE);
      const [et, etn] = pick(r, ETYPE);
      const [dc, dcn] = pick(r, tl === "1" ? [[["2", "Admit"], 6], [["3", "ส่งต่อ"], 3], [["5", "เสียชีวิต"], 1]] : DCH);
      const [pt, ptn] = pick(r, et === "1" ? [...PTTYPE, [["PA", "พ.ร.บ.ผู้ประสบภัยจากรถ"], 30]] : PTTYPE);
      const [dx, dxn] = pick(r, DX);
      const minute = Math.floor(r() * 60);
      const [yy, mm, dd] = date.split("-").map(Number);
      const at = new Date(yy, mm - 1, dd, hour, minute);
      if (at > now) continue; // ไม่สร้างผู้ป่วยในอนาคต
      // ผู้ป่วยที่มาภายใน 3 ชั่วโมงล่าสุดส่วนใหญ่ยังไม่บันทึกการจำหน่าย
      const pending = now.getTime() - at.getTime() < 3 * 3600_000 && r() < 0.7;
      const ymd = date.replace(/-/g, "").slice(2);
      // ระยะเวลารอ: ส่วนใหญ่อยู่ในเกณฑ์ บางส่วนเกิน
      const arriveMin = hour * 60 + minute;
      const triageDelay = r() < 0.82 ? Math.floor(r() * 5) : 5 + Math.floor(r() * 8);
      const target = WAIT_TARGET_DEMO[tl];
      const doctorWait =
        tl === "1" ? (r() < 0.75 ? 0 : 1 + Math.floor(r() * 4)) : Math.round(target * (r() < 0.78 ? 0.15 + r() * 0.85 : 1.05 + r() * 1.2));
      const elapsed = (now.getTime() - at.getTime()) / 60000;
      const seen = elapsed >= triageDelay + doctorWait;
      const referred = !pending && dc === "3";
      const [rh, rhn] = pick(r, REFER_HOSP);
      const reason = pick(r, REFER_REASON);
      const referMin = Math.min(arriveMin + 60 + Math.floor(r() * 150), 1439);
      const referIn = r() < 0.06;
      const inHosp = pick(r, REFER_IN_HOSP);
      out.push({
        vn: `${ymd}${String(hour).padStart(2, "0")}${String(seq).padStart(5, "0")}`,
        hn: String(100000 + Math.floor(r() * 90000)).padStart(9, "0"),
        vstdate: date,
        vsttime: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`,
        fname: "ผู้ป่วย",
        lname: `ทดลอง ${seq}`,
        sex: r() < 0.52 ? "1" : "2",
        age_y: Math.floor(Math.pow(r(), 1.25) * 92),
        pttype: pt,
        pttype_name: ptn,
        emergency_type: et,
        emergency_type_name: etn,
        triage_level: r() < 0.03 ? null : tl,
        triage_name: tn,
        er_pt_type_name: null,
        dch_type: pending ? null : dc,
        dch_type_name: pending ? null : dcn,
        pdx: dx,
        pdx_name: dxn,
        an: !pending && dc === "2" ? `${ymd}${String(seq).padStart(4, "0")}` : null,
        refer_out: referred ? 1 : 0,
        refer_hospcode: referred ? rh : null,
        refer_hosp_name: referred ? rhn : null,
        refer_reason: referred ? reason : null,
        refer_time: referred ? `${String(Math.floor(referMin / 60)).padStart(2, "0")}:${String(referMin % 60).padStart(2, "0")}:00` : null,
        refer_in: referIn ? 1 : 0,
        referin_hosp_name: referIn ? inHosp : null,
        arrive_min: arriveMin,
        triage_min: elapsed >= triageDelay ? arriveMin + triageDelay : null,
        doctor_min: seen ? arriveMin + triageDelay + doctorWait : null,
      });
    }
  }
  return out;
}

const EMS_TYPE: [string, number][] = [
  ["เจ็บป่วยฉุกเฉิน", 46],
  ["อุบัติเหตุจราจร", 30],
  ["อุบัติเหตุอื่น", 12],
  ["รับส่งต่อผู้ป่วย", 12],
];
const EMS_TEAM: [string, number][] = [["ALS", 35], ["BLS", 45], ["FR", 20]];
// ออก EMS มากช่วงเย็น-ค่ำ
const EMS_HOUR_W = [3, 2, 2, 1, 1, 1, 2, 3, 4, 4, 4, 4, 4, 4, 4, 5, 6, 7, 8, 8, 7, 6, 5, 4];

/** ข้อมูลออก EMS จำลอง — โครงสร้างตารางสมมติ ems_regist (โหมดสาธิตเท่านั้น) */
export function generateDemoEms(range: DateRange, now = new Date()): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let seq = 0;
  for (const date of eachDate(range.from, range.to)) {
    const r = rng(Number(date.replace(/-/g, "")) * 7 + 3);
    const n = 4 + Math.floor(r() * 6);
    const [yy, mm, dd] = date.split("-").map(Number);
    const runs: [number, number][] = [];
    for (let i = 0; i < n; i++) runs.push([pick(r, EMS_HOUR_W.map((w, h) => [h, w] as [number, number])), Math.floor(r() * 60)]);
    runs.sort((a, b) => a[0] * 60 + a[1] - (b[0] * 60 + b[1]));
    for (const [h, m] of runs) {
      if (new Date(yy, mm - 1, dd, h, m) > now) continue;
      seq++;
      const back = h * 60 + m + 35 + Math.floor(r() * 50);
      out.push({
        ems_no: `EMS${date.replace(/-/g, "").slice(2)}${String(seq).padStart(3, "0")}`,
        ems_date: date,
        ems_time: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`,
        ems_type: pick(r, EMS_TYPE),
        team_level: pick(r, EMS_TEAM),
        place: `หมู่ ${1 + Math.floor(r() * 12)} (สมมติ)`,
        back_time: `${String(Math.floor(back / 60) % 24).padStart(2, "0")}:${String(back % 60).padStart(2, "0")}:00`,
      });
    }
  }
  return out;
}
