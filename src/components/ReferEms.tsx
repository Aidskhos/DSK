import { useEffect, useMemo, useState } from "react";
import type { ErDataSource } from "../lib/dataSource";
import { emsShift, getEmsConfig, setEmsConfig, type EmsConfig, type EmsResult } from "../lib/ems";
import { countBy, eachDate, shiftOf, thaiDate, TRIAGE_DEFAULT_NAME, type CountItem } from "../lib/report";
import { SHIFT_INFO, SHIFT_ORDER } from "../lib/shift";
import type { ErVisit } from "../lib/types";
import { ChartCard, fmt, HBars, pct, useTheme, VBars } from "./charts";

export function ReferEms(props: {
  ds: ErDataSource;
  visits: ErVisit[];
  from: string;
  to: string;
  ems: EmsResult | null;
  emsLoading: boolean;
  emsError: string;
  onEmsConfigChanged: () => void;
}) {
  const th = useTheme();
  const { visits } = props;
  const out = useMemo(() => visits.filter((v) => v.refer_out).sort((a, b) => (b.vstdate + (b.vsttime ?? "")).localeCompare(a.vstdate + (a.vsttime ?? ""))), [visits]);
  const inn = useMemo(() => visits.filter((v) => v.refer_in), [visits]);
  const days = eachDate(props.from, props.to).length;

  const byHosp = countBy(out, (v) => v.refer_hospcode ?? v.refer_hosp_name, (v) => v.refer_hosp_name ?? v.refer_hospcode, 10);
  const byReason = countBy(out, (v) => v.refer_reason, (v) => v.refer_reason, 10);
  const byLevel: CountItem[] = ["1", "2", "3", "4", "5"].map((k) => ({
    key: k,
    label: `${k} ${TRIAGE_DEFAULT_NAME[k]}`,
    count: out.filter((v) => v.triage_level === k).length,
  }));
  const byShiftOut = SHIFT_ORDER.map((sh) => ({ sh, n: out.filter((v) => shiftOf(v.vsttime) === sh).length }));
  const inByHosp = countBy(inn, (v) => v.referin_hosp_name, (v) => v.referin_hosp_name, 10);
  const critical = out.filter((v) => v.triage_level === "1" || v.triage_level === "2").length;

  const runs = props.ems?.runs ?? [];
  const emsByShift = SHIFT_ORDER.map((sh) => ({ sh, n: runs.filter((r) => emsShift(r) === sh).length }));
  const emsByType = useMemo(
    () => {
      const m = new Map<string, number>();
      for (const r of runs) m.set(r.type ?? "ไม่ระบุ", (m.get(r.type ?? "ไม่ระบุ") ?? 0) + 1);
      return [...m].map(([k, c]) => ({ key: k, label: k, count: c })).sort((a, b) => b.count - a.count);
    },
    [runs],
  );
  const emsDaily = useMemo(() => {
    const m = new Map(eachDate(props.from, props.to).map((d) => [d, 0]));
    for (const r of runs) if (m.has(r.date)) m.set(r.date, m.get(r.date)! + 1);
    return [...m].map(([date, count]) => ({ date, label: date.slice(8) + "/" + date.slice(5, 7), count }));
  }, [runs, props.from, props.to]);

  return (
    <div className="grid" style={{ gap: 12 }}>
      <div className="grid kpis">
        <Kpi hero label="ส่งต่อ (Refer out)" value={fmt(out.length)} foot={`${pct(out.length, visits.length)} ของผู้ป่วย ER`} />
        <Kpi label="ส่งต่อระดับ 1–2" value={fmt(critical)} foot={pct(critical, out.length) + " ของการส่งต่อ"} />
        <Kpi label="รับส่งต่อ (Refer in)" value={fmt(inn.length)} foot={`${pct(inn.length, visits.length)} ของผู้ป่วย ER`} />
        <Kpi
          label="ออก EMS"
          value={props.ems?.columns ? fmt(runs.length) : "-"}
          foot={props.ems?.columns ? `เฉลี่ย ${(runs.length / Math.max(1, days)).toFixed(1)} ครั้ง/วัน` : "ยังไม่ได้ตั้งค่าตาราง EMS"}
        />
      </div>

      {/* ---------- ส่งต่อ ---------- */}
      <div className="grid cols-2">
        <ChartCard title="ส่งต่อไปโรงพยาบาล" sub="10 อันดับ" table={{ head: ["โรงพยาบาล", "ครั้ง"], rows: byHosp.map((i) => [i.label, i.count]) }}>
          {out.length ? <HBars items={byHosp} total={out.length} labelWidth={200} /> : <NoData />}
        </ChartCard>
        <ChartCard title="เหตุผลการส่งต่อ" table={{ head: ["เหตุผล", "ครั้ง"], rows: byReason.map((i) => [i.label, i.count]) }}>
          {out.length ? <HBars items={byReason} total={out.length} labelWidth={260} color={th["--series-2"]} /> : <NoData />}
        </ChartCard>
      </div>
      <div className="grid cols-2">
        <section className="card">
          <div className="card-head"><h3>ส่งต่อตามระดับคัดกรองและเวร</h3></div>
          <div className="tri-list">
            {byLevel.map((t) => (
              <div key={t.key} className="tri-row" style={{ ["--c" as string]: `var(--triage-${t.key})` }}>
                <span className={`badge l${t.key}`}>{t.key}</span>
                <span className="nm">{TRIAGE_DEFAULT_NAME[t.key]}</span>
                <span className="bar"><i style={{ width: out.length ? `${(t.count / out.length) * 100}%` : 0 }} /></span>
                <b className="num">{fmt(t.count)}</b>
              </div>
            ))}
          </div>
          <div className="shifts" style={{ marginTop: 12 }}>
            {byShiftOut.map((x) => (
              <div className="s" key={x.sh}>
                <div className="muted small">{SHIFT_INFO[x.sh].icon} {SHIFT_INFO[x.sh].name}</div>
                <div className="n num">{fmt(x.n)}</div>
              </div>
            ))}
          </div>
        </section>
        <ChartCard title="รับส่งต่อจาก" sub="Refer in · 10 อันดับ" table={{ head: ["ต้นทาง", "ครั้ง"], rows: inByHosp.map((i) => [i.label, i.count]) }}>
          {inn.length ? <HBars items={inByHosp} total={inn.length} labelWidth={200} /> : <NoData />}
        </ChartCard>
      </div>

      <section className="card">
        <div className="card-head"><h3>รายการส่งต่อ</h3><span className="sub">{fmt(out.length)} ราย</span></div>
        <div className="table-wrap" style={{ maxHeight: 480 }}>
          <table className="data">
            <thead>
              <tr><th>วันที่</th><th>มาถึง</th><th>ส่งต่อ</th><th>ผู้ป่วย</th><th>คัดกรอง</th><th>Dx หลัก</th><th>ส่งไป</th><th>เหตุผล</th></tr>
            </thead>
            <tbody>
              {out.slice(0, 300).map((v) => (
                <tr key={v.vn}>
                  <td>{thaiDate(v.vstdate)}</td>
                  <td className="num">{v.vsttime?.slice(0, 5) ?? "-"}</td>
                  <td className="num">{v.refer_time?.slice(0, 5) ?? "-"}</td>
                  <td>{[v.fname, v.lname].filter(Boolean).join(" ") || "-"}<div className="muted small num">HN {v.hn}</div></td>
                  <td>
                    {v.triage_level ? (
                      <span className="tri-chip" style={{ ["--c" as string]: `var(--triage-${v.triage_level}, var(--triage-5))` }}><i />{v.triage_level}</span>
                    ) : "-"}
                  </td>
                  <td title={v.pdx_name ?? ""}>{v.pdx ?? "-"}</td>
                  <td style={{ whiteSpace: "normal", minWidth: 160 }}>{v.refer_hosp_name ?? v.refer_hospcode ?? "-"}</td>
                  <td style={{ whiteSpace: "normal", minWidth: 160 }}>{v.refer_reason ?? "-"}</td>
                </tr>
              ))}
              {!out.length && <tr><td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>ไม่มีการส่งต่อในช่วงนี้</td></tr>}
            </tbody>
          </table>
        </div>
        {out.length > 300 && <p className="muted small">แสดง 300 รายการล่าสุด — ดูทั้งหมดและส่งออก CSV ได้ที่แท็บรายชื่อผู้ป่วย (กรอง "เฉพาะส่งต่อ")</p>}
      </section>

      {/* ---------- EMS ---------- */}
      <section className="card">
        <div className="card-head">
          <h3>การออกปฏิบัติการ EMS</h3>
          <span className="sub">
            {props.ems?.columns ? `จากตาราง ${props.ems.columns.table} (${props.ems.columns.date}${props.ems.columns.time ? `, ${props.ems.columns.time}` : ""})` : ""}
          </span>
        </div>
        {props.emsError && <div className="banner err">{props.emsError}</div>}
        {props.emsLoading && !props.ems ? (
          <div className="loading"><div className="spinner" />กำลังดึงข้อมูล EMS…</div>
        ) : !props.ems?.columns ? (
          <div className="banner warn">
            ไม่พบตารางข้อมูล EMS โดยอัตโนมัติ — เลือกตารางและคอลัมน์ที่เก็บการออก EMS ของโรงพยาบาลด้านล่าง
            {props.ems && props.ems.candidates.length > 0 && <> (ตารางที่ชื่อมี ems: {props.ems.candidates.join(", ")})</>}
          </div>
        ) : (
          <>
            {props.ems.truncated && <div className="banner warn">ข้อมูล EMS มากเกิน 5,000 รายการ แสดงเฉพาะส่วนแรก</div>}
            <div className="grid cols-3" style={{ marginBottom: 12 }}>
              <div>
                <div className="shifts">
                  {emsByShift.map((x) => (
                    <div className="s" key={x.sh}>
                      <div className="muted small">{SHIFT_INFO[x.sh].icon} {SHIFT_INFO[x.sh].name}</div>
                      <div className="n num">{fmt(x.n)}</div>
                      <div className="muted small">{pct(x.n, runs.length)}</div>
                    </div>
                  ))}
                </div>
                {runs.some((r) => r.minute === null) && <p className="muted small">ไม่มีเวลา {fmt(runs.filter((r) => r.minute === null).length)} ครั้ง (ไม่นับในเวร)</p>}
              </div>
              <div>
                <h4 className="mini-h">ประเภท</h4>
                {props.ems.columns.type ? <HBars items={emsByType.slice(0, 8)} total={runs.length} labelWidth={150} color={th["--series-2"]} /> : <p className="muted small">ยังไม่ได้เลือกคอลัมน์ประเภท</p>}
              </div>
              <div>
                <h4 className="mini-h">รายวัน</h4>
                <VBars data={emsDaily} xKey="label" yKey="count" height={170} color={th["--series-1"]} />
              </div>
            </div>
            <EmsTable ems={props.ems} />
          </>
        )}
        {props.ds.info.mode !== "demo" && <EmsSettings ds={props.ds} ems={props.ems} onSaved={props.onEmsConfigChanged} />}
      </section>
    </div>
  );
}

function EmsTable({ ems }: { ems: EmsResult }) {
  const c = ems.columns!;
  const first = ems.runs[0]?.raw ?? {};
  const fixed = [c.date, c.time, c.type].filter(Boolean) as string[];
  const extra = Object.keys(first).filter((k) => !fixed.includes(k)).slice(0, 6);
  const rows = [...ems.runs].reverse().slice(0, 200);
  const show = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  return (
    <div className="table-wrap" style={{ maxHeight: 420 }}>
      <table className="data">
        <thead>
          <tr>
            <th>วันที่</th><th>เวลา</th><th>เวร</th>{c.type && <th>ประเภท</th>}
            {extra.map((k) => <th key={k}>{k}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const sh = emsShift(r);
            return (
              <tr key={i}>
                <td>{thaiDate(r.date)}</td>
                <td className="num">{r.minute === null ? "-" : `${String(Math.floor(r.minute / 60)).padStart(2, "0")}:${String(r.minute % 60).padStart(2, "0")}`}</td>
                <td>{sh ? SHIFT_INFO[sh].short : "-"}</td>
                {c.type && <td>{r.type ?? "-"}</td>}
                {extra.map((k) => <td key={k}>{show(r.raw[k])}</td>)}
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={4 + extra.length} className="muted" style={{ textAlign: "center", padding: 24 }}>ไม่มีการออก EMS ในช่วงนี้</td></tr>}
        </tbody>
      </table>
      {ems.runs.length > 200 && <p className="muted small">แสดง 200 รายการล่าสุดจาก {fmt(ems.runs.length)}</p>}
    </div>
  );
}

function EmsSettings({ ds, ems, onSaved }: { ds: ErDataSource; ems: EmsResult | null; onSaved: () => void }) {
  const [cfg, setCfg] = useState<EmsConfig>(() => getEmsConfig());
  const [cols, setCols] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const table = cfg.table === "auto" ? ems?.columns?.table ?? "" : cfg.table === "none" ? "" : cfg.table;

  useEffect(() => {
    let alive = true;
    if (!table) {
      setCols([]);
      return;
    }
    ds.describe(table).then((c) => alive && setCols(c ? [...c].sort() : []), () => alive && setCols([]));
    return () => {
      alive = false;
    };
  }, [ds, table]);

  const tables = [...new Set([...(ems?.candidates ?? []), ...(ems?.columns ? [ems.columns.table] : [])])];
  const colSelect = (k: "date" | "time" | "type", label: string, allowNone: boolean) => (
    <label className="set-row">
      <span>{label}</span>
      <select value={cfg[k]} onChange={(e) => { setCfg({ ...cfg, [k]: e.target.value }); setSaved(false); }} aria-label={`EMS ${label}`}>
        <option value="auto">อัตโนมัติ{cfg.table === "auto" && ems?.columns?.[k] ? ` (${ems.columns[k]})` : ""}</option>
        {allowNone && <option value="none">ไม่ใช้</option>}
        {cols.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
    </label>
  );

  return (
    <details className="settings-card inner no-print" open={!ems?.columns}>
      <summary><b>ตั้งค่าแหล่งข้อมูล EMS</b> <span className="muted small">บันทึกในเบราว์เซอร์นี้</span></summary>
      <div className="settings-grid">
        <fieldset>
          <legend>ตาราง</legend>
          <label className="set-row">
            <span>ตาราง EMS</span>
            <select
              value={tables.includes(cfg.table) || cfg.table === "auto" || cfg.table === "none" ? cfg.table : "__custom"}
              onChange={(e) => { setCfg({ ...cfg, table: e.target.value === "__custom" ? "" : e.target.value }); setSaved(false); }}
              aria-label="ตาราง EMS"
            >
              <option value="auto">อัตโนมัติ</option>
              <option value="none">ไม่ใช้ EMS</option>
              {tables.map((t) => <option key={t} value={t}>{t}</option>)}
              <option value="__custom">พิมพ์ชื่อตารางเอง…</option>
            </select>
          </label>
          {!tables.includes(cfg.table) && cfg.table !== "auto" && cfg.table !== "none" && (
            <label className="set-row">
              <span>ชื่อตาราง</span>
              <input className="field" value={cfg.table} placeholder="เช่น ems_regist"
                onChange={(e) => { setCfg({ ...cfg, table: e.target.value.trim().toLowerCase() }); setSaved(false); }} />
            </label>
          )}
          {table && !cols.length && <p className="bad small">ไม่พบตาราง {table} หรือไม่มีสิทธิ์อ่าน</p>}
        </fieldset>
        <fieldset>
          <legend>คอลัมน์</legend>
          {colSelect("date", "วันที่ (date/datetime)", false)}
          {colSelect("time", "เวลาออก", true)}
          {colSelect("type", "ประเภท", true)}
        </fieldset>
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
        <button className="btn primary" onClick={() => { setEmsConfig(cfg); setSaved(true); onSaved(); }}>บันทึกและโหลดใหม่</button>
        {saved && <span className="ok small">✓ บันทึกแล้ว</span>}
        <span className="muted small">ไม่แน่ใจชื่อตาราง? ลองค้นที่แท็บตรวจสอบฐานข้อมูล เช่น <code>SHOW TABLES LIKE '%ems%'</code></span>
      </div>
    </details>
  );
}

function Kpi(p: { label: string; value: string; foot?: string; hero?: boolean }) {
  return (
    <div className={`card kpi ${p.hero ? "hero brand" : ""}`}>
      <div className="label">{p.label}</div>
      <div className="value">{p.value}</div>
      {p.foot && <div className="foot">{p.foot}</div>}
    </div>
  );
}

function NoData() {
  return <div className="muted small" style={{ padding: "24px 0", textAlign: "center" }}>ไม่มีข้อมูล</div>;
}
