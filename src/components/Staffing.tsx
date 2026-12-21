import { useMemo, useState } from "react";
import { emsShift, type EmsRun } from "../lib/ems";
import type { ErDataSource } from "../lib/dataSource";
import {
  computeShift,
  escortLoad,
  DEFAULT_PROD_SETTINGS,
  LEVEL_KEYS,
  productivityTable,
  staffKey,
  STATUS_LABEL,
  summarizeProductivity,
  type LevelKey,
  type ProdSettings,
  type ShiftProductivity,
  STAFF_FIELDS,
  type StaffCount,
} from "../lib/productivity";
import { thaiDate, type Shift } from "../lib/report";
import { SHIFT_INFO, SHIFT_ORDER, shiftStatus } from "../lib/shift";
import type { ErVisit } from "../lib/types";
import { fmt } from "./charts";
import { useStaffing, type StaffingStatus } from "./useStaffing";

const LEVEL_LABEL: Record<LevelKey, string> = {
  "1": "ระดับ 1 วิกฤต",
  "2": "ระดับ 2 ฉุกเฉิน",
  "3": "ระดับ 3 เร่งด่วน",
  "4": "ระดับ 4 เร่งด่วนน้อย",
  "5": "ระดับ 5 ไม่ฉุกเฉิน",
  unknown: "ไม่ระบุระดับ",
};

const pctText = (p: number | null) => (p === null ? "-" : `${p.toFixed(0)}%`);
const hrs = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));

/* ======================= แท็บอัตรากำลัง ======================= */

export function Staffing(props: { ds: ErDataSource; visits: ErVisit[]; from: string; to: string; emsRuns: EmsRun[] | null; reloadKey?: unknown }) {
  const { settings, setSettings, staffMap, setStaff, status, localCount, migrateLocal } = useStaffing(props.ds, props.from, props.to, props.reloadKey);
  const [page, setPage] = useState(0);

  const rows = useMemo(
    () =>
      productivityTable(props.visits, props.from, props.to, staffMap, settings, (d, sh) => shiftStatus({ date: d, shift: sh }) === "future", props.emsRuns),
    [props.visits, props.from, props.to, staffMap, settings, props.emsRuns],
  );
  const hospitals = useMemo(() => {
    const m = new Map<string, { name: string; count: number }>();
    for (const v of props.visits) {
      if (!v.refer_out || !v.refer_hospcode) continue;
      const h = m.get(v.refer_hospcode) ?? { name: v.refer_hosp_name ?? v.refer_hospcode, count: 0 };
      h.count++;
      m.set(v.refer_hospcode, h);
    }
    return [...m].map(([code, h]) => ({ code, ...h })).sort((a, b) => b.count - a.count);
  }, [props.visits]);
  const sum = useMemo(() => summarizeProductivity(rows), [rows]);
  const emsBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of props.emsRuns ?? []) {
      const sh = emsShift(r);
      if (sh) m.set(staffKey(r.date, sh), (m.get(staffKey(r.date, sh)) ?? 0) + 1);
    }
    return m;
  }, [props.emsRuns]);
  const recorded = rows.filter((r) => r.recorded).length;

  const PAGE = 60;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const shown = rows.slice(cur * PAGE, cur * PAGE + PAGE);

  return (
    <div className="grid" style={{ gap: 12 }}>
      <section className="card">
        <div className="card-head">
          <h3>Productivity ของพยาบาลห้องฉุกเฉินรายเวร</h3>
          <span className="sub">{fmt(rows.length)} เวร · บันทึกจำนวนเจ้าหน้าที่แล้ว {fmt(recorded)} เวร</span>
        </div>
        <div className="formula">
          <b>Productivity</b> = ชั่วโมงการพยาบาลที่ผู้ป่วยต้องการ × 100 ÷ (จำนวนพยาบาล × {hrs(settings.hoursPerStaff)} ชม.
          {" "}<b>− ชม.ที่ออกไปส่งต่อ{settings.escort.ems ? "/EMS" : ""}</b>)
          <span className="muted small">
            {" "}· ชั่วโมงที่ต้องการ = Σ จำนวนผู้ป่วยแต่ละระดับ × ชั่วโมงการพยาบาลต่อราย · พยาบาล = RN{settings.countPn ? " + PN" : ""}
            {" "}· ออกส่งต่อ 1 ครั้ง = {settings.escort.referNurses} คน × ไป-กลับ {hrs(settings.escort.referHours)} ชม. (กำหนดตามโรงพยาบาลปลายทางได้)
          </span>
        </div>
        <div className="prod-legend">
          <span className="ps low">ต่ำกว่า {settings.low}% · {STATUS_LABEL.low}</span>
          <span className="ps ok">{settings.low}–{settings.high}% · {STATUS_LABEL.ok}</span>
          <span className="ps high">สูงกว่า {settings.high}% · {STATUS_LABEL.high}</span>
        </div>

        <div className="wait-tiles">
          <Tile label="Productivity เฉลี่ย" value={pctText(sum.avg)} foot={`ก่อนหักเวลาส่งต่อ ${pctText(sum.avgBase)} · ${fmt(sum.shifts)} เวร`} />
          <Tile label="ออกไปส่งต่อ" value={fmt(sum.refers)} foot={`ครั้ง · เสียเวลาพยาบาล ${hrs(sum.lostHours)} ชม.`} tone={sum.lostHours ? "warn" : undefined} />
          <Tile label="เหมาะสม" value={fmt(sum.ok)} foot={`เวร (${settings.low}–${settings.high}%)`} />
          <Tile label="งานมากกว่ากำลังคน" value={fmt(sum.high)} foot={`เวร (> ${settings.high}%)`} tone={sum.high ? "bad" : undefined} />
          <Tile label="กำลังคนมากกว่างาน" value={fmt(sum.low)} foot={`เวร (< ${settings.low}%)`} tone={sum.low ? "warn" : undefined} />
          {SHIFT_ORDER.map((sh) => (
            <Tile
              key={sh}
              label={`เฉลี่ย${SHIFT_INFO[sh].name}`}
              value={pctText(sum.byShift[sh].avg)}
              foot={`ผู้ป่วย ${fmt(sum.byShift[sh].patients)} ราย / ${fmt(sum.byShift[sh].shifts)} เวร`}
            />
          ))}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>อัตรากำลังรายเวร</h3>
          <span className="sub">กรอกจำนวนเจ้าหน้าที่จริงของแต่ละเวร — ช่องสีจาง = ใช้จำนวนปกติของเวร</span>
          <div className="right no-print" style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <SaveState status={status} />
            <button className="btn sm" onClick={() => downloadCsv(rows, emsBy, settings)} disabled={!rows.length}>⬇ CSV</button>
          </div>
        </div>
        <StoreBanner status={status} localCount={localCount} onMigrate={migrateLocal} />
        <div className="table-wrap" style={{ opacity: status.loading ? 0.6 : 1 }}>
          <table className="data staff-table">
            <thead>
              <tr>
                <th rowSpan={2}>วันที่</th>
                <th rowSpan={2}>เวร</th>
                <th rowSpan={2} className="r">ผู้ป่วย</th>
                <th colSpan={6} className="c">จำนวนตามระดับคัดกรอง</th>
                <th rowSpan={2} className="r">ชม.ที่<br />ต้องการ</th>
                <th colSpan={3} className="c">เจ้าหน้าที่ (คน)</th>
                <th rowSpan={2} className="r">ชม.<br />พยาบาล</th>
                <th colSpan={3} className="c">ออกนอก ER</th>
                <th rowSpan={2} className="r">ชม.อยู่<br />ใน ER</th>
                <th rowSpan={2} style={{ minWidth: 180 }}>Productivity</th>
                <th rowSpan={2} className="r">ควรมี<br />พยาบาล</th>
              </tr>
              <tr>
                {LEVEL_KEYS.map((k) => (
                  <th key={k} className="r lv">
                    {k === "unknown" ? "?" : <span className={`badge l${k}`} style={{ ["--c" as string]: `var(--triage-${k})` }}>{k}</span>}
                  </th>
                ))}
                <th className="r">RN</th>
                <th className="r">PN</th>
                <th className="r">NA</th>
                <th className="r">ส่งต่อ</th>
                <th className="r">EMS</th>
                <th className="r" title="ชั่วโมงพยาบาลที่ออกไป — ว่าง = คำนวณอัตโนมัติ">ชม.</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={staffKey(r.date, r.shift)} className={`st-${r.status}`}>
                  <td>{thaiDate(r.date)}</td>
                  <td>{SHIFT_INFO[r.shift].icon} {SHIFT_INFO[r.shift].short}</td>
                  <td className="r num"><b>{fmt(r.patients)}</b></td>
                  {LEVEL_KEYS.map((k) => (
                    <td key={k} className={`r num ${r.byLevel[k] ? "" : "muted"}`}>{r.byLevel[k]}</td>
                  ))}
                  <td className="r num">{hrs(r.requiredHours)}</td>
                  {STAFF_FIELDS.map((f) => (
                    <td key={f} className="r">
                      <StaffInput
                        value={r.staff[f]}
                        isDefault={!r.recorded}
                        label={`${f.toUpperCase()} ${thaiDate(r.date)} ${SHIFT_INFO[r.shift].name}`}
                        onChange={(v) => setStaff(r.date, r.shift, { ...r.staff, [f]: v })}
                      />
                    </td>
                  ))}
                  <td className="r num">{hrs(r.availableHours)}</td>
                  <td className={`r num ${r.escort.refers ? "" : "muted"}`}>{r.escort.refers}</td>
                  <td className="r num muted">{props.emsRuns ? fmt(emsBy.get(staffKey(r.date, r.shift)) ?? 0) : "-"}</td>
                  <td className="r">
                    <LostInput
                      row={r}
                      label={`ชม.ออกนอก ER ${thaiDate(r.date)} ${SHIFT_INFO[r.shift].name}`}
                      onChange={(lost) => setStaff(r.date, r.shift, withLost(r.staff, lost))}
                    />
                  </td>
                  <td className="r num">{hrs(r.effectiveHours)}</td>
                  <td><ProdBar row={r} settings={settings} /></td>
                  <td className="r num">{r.neededNurses.toFixed(1)}</td>
                </tr>
              ))}
              {!rows.length && (
                <tr><td colSpan={20} className="muted" style={{ textAlign: "center", padding: 24 }}>ไม่มีเวรในช่วงวันที่นี้</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="pager no-print">
            <button className="btn sm" disabled={cur === 0} onClick={() => setPage(cur - 1)}>‹ ใหม่กว่า</button>
            <span className="small muted">หน้า {cur + 1} / {pages}</span>
            <button className="btn sm" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>เก่ากว่า ›</button>
          </div>
        )}
        <p className="muted small" style={{ marginBottom: 0 }}>
          ที่เก็บข้อมูล: {status.where} · ปุ่ม CSV ใช้เก็บสำเนาหรือส่งต่อ ·
          ผู้ป่วยนับตามเวลาลงทะเบียน (ovst.vsttime) · NA ไม่นับใน Productivity ·
          เวลาออกไปส่งต่อเริ่มนับจากเวลาส่งต่อ (referout.refer_time) และแบ่งลงเวรที่ทับช่วงนั้น · ช่อง "ชม." กรอกเวลาจริงทับค่าอัตโนมัติได้
        </p>
      </section>

      <ProdSettingsCard settings={settings} onChange={setSettings} hospitals={hospitals} />
    </div>
  );
}

/* ======================= การ์ดในรายงานเวร ======================= */

export function ShiftStaffCard(props: {
  ds: ErDataSource;
  rows: ErVisit[];
  /** ผู้ป่วยทั้งวัน (ใช้หาเวลาออกไปส่งต่อที่คาบเกี่ยวเวรนี้) */
  dayVisits: ErVisit[];
  emsRuns: EmsRun[] | null;
  date: string;
  shift: Shift;
  emsCount: number | null;
  reloadKey?: unknown;
}) {
  const { settings, staffMap, setStaff, status } = useStaffing(props.ds, props.date, props.date, props.reloadKey);
  const k = staffKey(props.date, props.shift);
  const rec = staffMap[k];
  const load = useMemo(() => escortLoad(props.dayVisits, props.emsRuns, settings).get(k), [props.dayVisits, props.emsRuns, settings, k]);
  const r = computeShift(props.rows, props.date, props.shift, rec ?? settings.defaults[props.shift], !!rec, settings, load);

  return (
    <section className="card staff-card">
      <div className="card-head">
        <h3>อัตรากำลังและ Productivity เวรนี้</h3>
        <span className="sub">{rec ? "บันทึกแล้ว" : "ใช้จำนวนปกติของเวร — แก้ตัวเลขเพื่อบันทึก"}</span>
        <div className="right no-print"><SaveState status={status} /></div>
      </div>
      {status.error && <div className="banner err small no-print">{status.error}</div>}
      <div className="staff-row">
        {STAFF_FIELDS.map((f) => (
          <label key={f} className="staff-field">
            <span>{{ rn: "พยาบาลวิชาชีพ (RN)", pn: "พยาบาลเทคนิค/ผช.พยาบาล (PN)", na: "ผู้ช่วยเหลือคนไข้ (NA)" }[f]}</span>
            <StaffInput value={r.staff[f]} isDefault={!rec} label={f.toUpperCase()} onChange={(v) => setStaff(props.date, props.shift, { ...r.staff, [f]: v })} big />
          </label>
        ))}
        <div className="staff-field">
          <span>ออกไปส่งต่อ{settings.escort.ems ? "/EMS" : ""} (ชม.พยาบาล)</span>
          <LostInput row={r} label="ชม.ออกนอก ER" big onChange={(lost) => setStaff(props.date, props.shift, withLost(r.staff, lost))} />
          <small className="muted">ส่งต่อ {r.escort.refers} ครั้ง{r.lostManual ? " · กรอกเอง" : " · คำนวณอัตโนมัติ"}</small>
        </div>
        <div className="staff-out">
          <div className="l">Productivity</div>
          <div className={`v num ps-${r.status}`}>{pctText(r.productivity)}</div>
          <div className="f">
            {STATUS_LABEL[r.status]}
            {r.lostHours > 0 && <> · ก่อนหักเวลาส่งต่อ {pctText(r.productivityBase)}</>}
          </div>
        </div>
        <div className="staff-out">
          <div className="l">ชม.ที่ต้องการ / ชม.พยาบาลใน ER</div>
          <div className="v num">{hrs(r.requiredHours)} / {hrs(r.effectiveHours)}</div>
          <div className="f">
            {r.lostHours > 0 ? `จาก ${hrs(r.availableHours)} ชม. ออกไป ${hrs(r.lostHours)} ชม. · ` : ""}ควรมีพยาบาล {r.neededNurses.toFixed(1)} คน
          </div>
        </div>
        {props.emsCount !== null && (
          <div className="staff-out">
            <div className="l">ออก EMS</div>
            <div className="v num">{fmt(props.emsCount)}</div>
            <div className="f">ครั้งในเวรนี้</div>
          </div>
        )}
      </div>
      {rec && (
        <button className="link small no-print" onClick={() => setStaff(props.date, props.shift, null)}>คืนเป็นจำนวนปกติ</button>
      )}
    </section>
  );
}

/* ======================= ส่วนย่อย ======================= */

function SaveState({ status }: { status: StaffingStatus }) {
  const icon = status.kind === "hosxp" ? "☁" : "💻";
  const text = status.loading
    ? "กำลังโหลด…"
    : status.saving
      ? "กำลังบันทึก…"
      : status.savedAt
        ? `บันทึกแล้ว ${status.savedAt.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}`
        : status.kind === "hosxp"
          ? "ใช้ร่วมกันทุกเครื่อง"
          : "เก็บในเครื่องนี้";
  return (
    <span className={`save-state ${status.kind} ${status.error ? "err" : ""}`} title={status.where}>
      <span aria-hidden="true">{icon}</span> {text}
    </span>
  );
}

function StoreBanner(p: { status: StaffingStatus; localCount: number; onMigrate: () => void }) {
  const { status } = p;
  return (
    <>
      {status.error && <div className="banner err small no-print">{status.error}</div>}
      {status.fellBack && (
        <div className="banner warn small no-print">
          ตอนนี้ตัวเลขเก็บในเบราว์เซอร์เครื่องนี้เท่านั้น เครื่องอื่นจะไม่เห็น — ตรวจสิทธิ์ผู้ใช้ HOSxP ในการอ่าน/ตั้งค่าตัวแปรระบบ (sys_var) แล้วเปิดรายงานใหม่
        </div>
      )}
      {p.localCount > 0 && status.kind === "hosxp" && (
        <div className="banner info small no-print">
          เครื่องนี้มีอัตรากำลังที่บันทึกไว้ก่อนหน้า {fmt(p.localCount)} เวร (เก็บในเบราว์เซอร์){" "}
          <button className="btn sm" onClick={p.onMigrate} disabled={status.saving}>ย้ายขึ้นฐานข้อมูลกลาง</button>
          <span className="muted"> (ทับค่าของเวรเดียวกันในฐานข้อมูล)</span>
        </div>
      )}
    </>
  );
}

function withLost(staff: StaffCount, lost: number | null): StaffCount {
  const { lost: _old, ...rest } = staff;
  void _old;
  return lost === null ? rest : { ...rest, lost };
}

/** ชั่วโมงที่พยาบาลออกนอก ER: ว่าง = ใช้ค่าคำนวณ (แสดงเป็น placeholder) */
function LostInput(p: { row: ShiftProductivity; label: string; big?: boolean; onChange: (v: number | null) => void }) {
  // ค่าคำนวณอัตโนมัติ (แสดงจาง ๆ เมื่อยังไม่ได้กรอกเอง)
  const auto = p.row.escort.referHours + p.row.escort.emsHours;
  const [text, setText] = useState<string | null>(null);
  const value = text ?? (p.row.lostManual ? String(p.row.staff.lost) : "");
  return (
    <input
      type="number"
      min={0}
      max={99}
      step={0.5}
      inputMode="decimal"
      className={`staff-input lost ${p.row.lostManual ? "" : "is-default"} ${p.big ? "big" : ""}`}
      value={value}
      placeholder={hrs(+auto.toFixed(1))}
      aria-label={p.label}
      title={p.row.lostManual ? "กรอกเอง — ลบให้ว่างเพื่อกลับไปคำนวณอัตโนมัติ" : "คำนวณอัตโนมัติจากการส่งต่อ — พิมพ์เพื่อใส่เวลาจริง"}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (t.trim() === "") p.onChange(null);
        else {
          const v = Number(t);
          if (Number.isFinite(v) && v >= 0) p.onChange(Math.min(99, Math.round(v * 100) / 100));
        }
      }}
      onBlur={() => setText(null)}
    />
  );
}

function StaffInput(p: { value: number; isDefault: boolean; label: string; onChange: (v: number) => void; big?: boolean }) {
  return (
    <input
      type="number"
      min={0}
      max={99}
      step={1}
      inputMode="numeric"
      className={`staff-input ${p.isDefault ? "is-default" : ""} ${p.big ? "big" : ""}`}
      value={p.value}
      aria-label={p.label}
      onChange={(e) => {
        const v = Math.max(0, Math.min(99, Math.floor(Number(e.target.value) || 0)));
        p.onChange(v);
      }}
    />
  );
}

function ProdBar({ row, settings }: { row: ShiftProductivity; settings: ProdSettings }) {
  if (row.productivity === null) return <span className="bad small">ไม่มีพยาบาลอยู่ใน ER</span>;
  const max = Math.max(150, settings.high + 20);
  return (
    <span className="prod-bar" title={STATUS_LABEL[row.status]}>
      <span className="track">
        <i className={`fill ps-${row.status}`} style={{ width: `${Math.min(100, (row.productivity / max) * 100)}%` }} />
        <i className="band" style={{ left: `${(settings.low / max) * 100}%`, width: `${((settings.high - settings.low) / max) * 100}%` }} />
      </span>
      <b className={`num ps-${row.status}`}>
        {pctText(row.productivity)}
        {row.lostHours > 0 && <small className="base" title="ก่อนหักเวลาออกไปส่งต่อ">ก่อนหัก {pctText(row.productivityBase)}</small>}
      </b>
    </span>
  );
}

function Tile(p: { label: string; value: string; foot?: string; tone?: "warn" | "bad" }) {
  return (
    <div className={`wt ${p.tone ?? ""}`}>
      <div className="l">{p.label}</div>
      <div className="v num">{p.value}</div>
      {p.foot && <div className="f">{p.foot}</div>}
    </div>
  );
}

function ProdSettingsCard({ settings, onChange, hospitals }: {
  settings: ProdSettings;
  onChange: (s: ProdSettings) => void;
  hospitals: { code: string; name: string; count: number }[];
}) {
  const e = settings.escort;
  const setE = (patch: Partial<ProdSettings["escort"]>) => onChange({ ...settings, escort: { ...e, ...patch } });
  const num = (v: string, d: number) => {
    const x = Number(v);
    return Number.isFinite(x) && x >= 0 ? x : d;
  };
  return (
    <details className="card settings-card no-print">
      <summary><h3>ตั้งค่าการคำนวณ</h3><span className="sub">ชั่วโมงการพยาบาลต่อราย, เกณฑ์, จำนวนเจ้าหน้าที่ปกติ</span></summary>
      <div className="settings-grid">
        <fieldset>
          <legend>ชั่วโมงการพยาบาลต่อผู้ป่วย 1 ราย</legend>
          {LEVEL_KEYS.map((k) => (
            <label key={k} className="set-row">
              <span>{LEVEL_LABEL[k]}</span>
              <input type="number" min={0} step={0.01} value={settings.hours[k]}
                onChange={(e) => onChange({ ...settings, hours: { ...settings.hours, [k]: num(e.target.value, settings.hours[k]) } })} />
              <span className="muted small">ชม.</span>
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>เกณฑ์และชั่วโมงทำงาน</legend>
          <label className="set-row">
            <span>ชั่วโมงทำงานต่อคนต่อเวร</span>
            <input type="number" min={1} max={12} step={0.5} value={settings.hoursPerStaff}
              onChange={(e) => onChange({ ...settings, hoursPerStaff: num(e.target.value, settings.hoursPerStaff) || settings.hoursPerStaff })} />
            <span className="muted small">ชม.</span>
          </label>
          <label className="set-row">
            <span>เหมาะสมตั้งแต่</span>
            <input type="number" min={0} max={200} value={settings.low} onChange={(e) => onChange({ ...settings, low: num(e.target.value, settings.low) })} />
            <span className="muted small">%</span>
          </label>
          <label className="set-row">
            <span>ถึง</span>
            <input type="number" min={0} max={300} value={settings.high} onChange={(e) => onChange({ ...settings, high: num(e.target.value, settings.high) })} />
            <span className="muted small">%</span>
          </label>
          <label className="set-row check">
            <input type="checkbox" checked={settings.countPn} onChange={(e) => onChange({ ...settings, countPn: e.target.checked })} />
            <span>นับพยาบาลเทคนิค/ผู้ช่วยพยาบาล (PN) เป็นกำลังการพยาบาล</span>
          </label>
        </fieldset>
        <fieldset>
          <legend>จำนวนเจ้าหน้าที่ปกติของแต่ละเวร</legend>
          <div className="set-row head"><span /><span>RN</span><span>PN</span><span>NA</span></div>
          {SHIFT_ORDER.map((sh) => (
            <div key={sh} className="set-row four">
              <span>{SHIFT_INFO[sh].name}</span>
              {STAFF_FIELDS.map((f) => (
                <input key={f} type="number" min={0} max={99} value={settings.defaults[sh][f]} aria-label={`${SHIFT_INFO[sh].name} ${f.toUpperCase()}`}
                  onChange={(e) => onChange({ ...settings, defaults: { ...settings.defaults, [sh]: { ...settings.defaults[sh], [f]: Math.floor(num(e.target.value, 0)) } } })} />
              ))}
            </div>
          ))}
        </fieldset>
      </div>
      <div className="settings-grid">
        <fieldset>
          <legend>พยาบาลออกไปส่งต่อ (refer)</legend>
          <label className="set-row">
            <span>พยาบาลที่ไปต่อครั้ง</span>
            <input type="number" min={0} max={5} step={1} value={e.referNurses} onChange={(ev) => setE({ referNurses: Math.floor(num(ev.target.value, e.referNurses)) })} />
            <span className="muted small">คน</span>
          </label>
          <label className="set-row">
            <span>เวลาไป-กลับ (ค่าปกติ)</span>
            <input type="number" min={0} max={48} step={0.25} value={e.referHours} onChange={(ev) => setE({ referHours: num(ev.target.value, e.referHours) })} />
            <span className="muted small">ชม.</span>
          </label>
          <div className="set-levels">
            <span className="small">นับการส่งต่อของผู้ป่วยระดับ</span>
            {LEVEL_KEYS.map((k) => (
              <label key={k} className="chk">
                <input type="checkbox" checked={e.referLevels[k]} onChange={(ev) => setE({ referLevels: { ...e.referLevels, [k]: ev.target.checked } })} />
                {k === "unknown" ? "ไม่ระบุ" : k}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>เวลาไป-กลับตามโรงพยาบาลปลายทาง</legend>
          {hospitals.length === 0 && <span className="muted small">ไม่มีการส่งต่อในช่วงวันที่นี้ (หรือไม่มีรหัสโรงพยาบาลปลายทาง)</span>}
          {hospitals.slice(0, 12).map((h) => (
            <label key={h.code} className="set-row">
              <span title={h.code}>{h.name} <span className="muted small">({h.count})</span></span>
              <input
                type="number"
                min={0}
                max={48}
                step={0.25}
                value={e.byHosp[h.code] ?? ""}
                placeholder={hrs(e.referHours)}
                onChange={(ev) => {
                  const byHosp = { ...e.byHosp };
                  if (ev.target.value === "") delete byHosp[h.code];
                  else byHosp[h.code] = num(ev.target.value, e.referHours);
                  setE({ byHosp });
                }}
              />
              <span className="muted small">ชม.</span>
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>ออก EMS</legend>
          <label className="set-row check">
            <input type="checkbox" checked={e.ems} onChange={(ev) => setE({ ems: ev.target.checked })} />
            <span>หักเวลาออก EMS ด้วย (เมื่อพยาบาล ER ออกเป็นทีม EMS)</span>
          </label>
          <label className="set-row">
            <span>พยาบาลต่อครั้ง</span>
            <input type="number" min={0} max={5} step={1} value={e.emsNurses} disabled={!e.ems} onChange={(ev) => setE({ emsNurses: Math.floor(num(ev.target.value, e.emsNurses)) })} />
            <span className="muted small">คน</span>
          </label>
          <label className="set-row">
            <span>เวลาต่อครั้ง</span>
            <input type="number" min={0} max={24} step={0.25} value={e.emsHours} disabled={!e.ems} onChange={(ev) => setE({ emsHours: num(ev.target.value, e.emsHours) })} />
            <span className="muted small">ชม.</span>
          </label>
        </fieldset>
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10, flexWrap: "wrap" }}>
        <button className="btn" onClick={() => onChange(DEFAULT_PROD_SETTINGS)}>คืนค่าเริ่มต้น</button>
        <span className="muted small">
          ค่าเริ่มต้น 3.2 / 2.5 / 1 / 0.5 / 0.24 ชม. ตามระดับ 1–5 และเกณฑ์ 90–110% เป็นค่าที่ใช้กันทั่วไป — ควรปรับตามแนวทางของกลุ่มการพยาบาลโรงพยาบาล
        </span>
      </div>
    </details>
  );
}

function downloadCsv(rows: ShiftProductivity[], emsBy: Map<string, number>, s: ProdSettings) {
  const head = ["วันที่", "เวร", "ผู้ป่วย", "ระดับ1", "ระดับ2", "ระดับ3", "ระดับ4", "ระดับ5", "ไม่ระบุ", "ชม.ที่ต้องการ",
    "RN", "PN", "NA", "บันทึกแล้ว", "ชม.พยาบาล", "ออกส่งต่อ(ครั้ง)", "ออก EMS", "ชม.ออกนอก ER", "กรอกเอง", "ชม.อยู่ใน ER",
    "Productivity ก่อนหัก(%)", "Productivity(%)", "สถานะ", "ควรมีพยาบาล"];
  const lines = rows.map((r) => [
    r.date, SHIFT_INFO[r.shift].name, r.patients, ...LEVEL_KEYS.map((k) => r.byLevel[k]), r.requiredHours.toFixed(2),
    r.staff.rn, r.staff.pn, r.staff.na, r.recorded ? "ใช่" : "ค่าปกติ", r.availableHours,
    r.escort.refers, emsBy.get(staffKey(r.date, r.shift)) ?? 0, r.lostHours.toFixed(2), r.lostManual ? "ใช่" : "", r.effectiveHours.toFixed(2),
    r.productivityBase === null ? "" : r.productivityBase.toFixed(1),
    r.productivity === null ? "" : r.productivity.toFixed(1), STATUS_LABEL[r.status], r.neededNurses.toFixed(2),
  ].join(","));
  const note = `# ชม.ทำงานต่อคน ${s.hoursPerStaff}, เกณฑ์ ${s.low}-${s.high}%, นับ PN: ${s.countPn ? "ใช่" : "ไม่"}, ส่งต่อ ${s.escort.referNurses} คน x ${s.escort.referHours} ชม., หัก EMS: ${s.escort.ems ? "ใช่" : "ไม่"}`;
  const blob = new Blob(["\uFEFF" + [head.join(","), ...lines, note].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `er-productivity_${rows.at(-1)?.date ?? ""}_${rows[0]?.date ?? ""}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}
