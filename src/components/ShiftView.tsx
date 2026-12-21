import { useMemo, useState } from "react";
import { sexLabel, summarize, thaiDate } from "../lib/report";
import {
  currentShift,
  inShift,
  isCritical,
  isDeath,
  isPending,
  SHIFT_INFO,
  SHIFT_ORDER,
  shiftHourly,
  shiftStatus,
  stepShift,
  type ShiftRef,
} from "../lib/shift";
import type { ErVisit } from "../lib/types";
import type { TimeKind } from "../lib/erQuery";
import { minutesSince, waitState } from "../lib/waitTime";
import { fmt, pct, useTheme, VBars } from "./charts";
import { WaitBadge, WaitTimes } from "./WaitTimes";
import { ShiftStaffCard } from "./Staffing";
import { emsShift, type EmsRun } from "../lib/ems";
import type { ErDataSource } from "../lib/dataSource";

type Filter = "all" | "critical" | "pending" | "overwait" | "admit" | "refer";

function makeFilters(nowMin: number | null): { key: Filter; label: string; test: (v: ErVisit) => boolean }[] {
  return [
    { key: "all", label: "ทั้งหมด", test: () => true },
    { key: "critical", label: "ระดับ 1–2", test: isCritical },
    { key: "pending", label: "รอจำหน่าย", test: isPending },
    { key: "overwait", label: "รอพบแพทย์เกินเกณฑ์", test: (v) => isOverWait(v, nowMin) },
    { key: "admit", label: "Admit", test: (v) => !!v.an },
    { key: "refer", label: "ส่งต่อ", test: (v) => !!v.refer_out },
  ];
}

function isOverWait(v: ErVisit, nowMin: number | null): boolean {
  const st = waitState(v, nowMin).state;
  return st === "over" || st === "waiting-over";
}

export function ShiftView(props: {
  shift: ShiftRef;
  onShift: (s: ShiftRef) => void;
  visits: ErVisit[] | null;
  loading: boolean;
  loadedAt: Date | null;
  onReload: () => void;
  autoRefresh: boolean;
  userName: string;
  timeColumns: Record<TimeKind, string | null> | null;
  onConfigureTime?: () => void;
  /** null = ไม่มีข้อมูล EMS */
  emsRuns: EmsRun[] | null;
  ds: ErDataSource;
  /** เปิดหน้าต่างส่งสรุปเวรเข้า MOPH Notify */
  onNotify?: () => void;
}) {
  const th = useTheme();
  const { shift: ref } = props;
  const info = SHIFT_INFO[ref.shift];
  const status = shiftStatus(ref);
  const [filter, setFilter] = useState<Filter>("all");

  const rows = useMemo(
    () =>
      (props.visits ?? [])
        .filter((v) => inShift(v, ref))
        .sort((a, b) => (b.vsttime ?? "").localeCompare(a.vsttime ?? "")),
    [props.visits, ref],
  );
  const s = useMemo(() => summarize(rows, ref.date, ref.date), [rows, ref.date]);
  const hourly = useMemo(() => shiftHourly(rows, ref.shift), [rows, ref.shift]);
  const critical = rows.filter(isCritical).length;
  const pending = rows.filter(isPending);
  const deaths = rows.filter(isDeath).length;
  // เวรที่กำลังดำเนินอยู่: นับเวลารอของผู้ป่วยที่ยังไม่พบแพทย์ ณ ขณะนี้
  const nowMin = status === "active" ? minutesSince(ref.date) : null;
  const FILTERS = makeFilters(nowMin);
  const waitingOver = nowMin === null ? undefined : rows.filter((v) => waitState(v, nowMin).state === "waiting-over").length;
  const watch = rows
    .filter((v) => isPending(v) || isCritical(v) || waitState(v, nowMin).state === "waiting-over")
    // ผู้ที่กำลังรอเกินเกณฑ์ขึ้นก่อน
    .sort((a, b) => Number(waitState(b, nowMin).state === "waiting-over") - Number(waitState(a, nowMin).state === "waiting-over"));
  const emsCount = props.emsRuns ? props.emsRuns.filter((r) => r.date === ref.date && emsShift(r) === ref.shift).length : null;
  const referIn = rows.filter((v) => v.refer_in).length;
  const filterTest = FILTERS.find((f) => f.key === filter)!.test;
  const shown = rows.filter(filterTest);
  const now = currentShift();
  const isNow = ref.date === now.date && ref.shift === now.shift;

  return (
    <div className="shift-view">
      {/* ---------- เลือกเวร ---------- */}
      <section className="shift-picker glass no-print">
        <div className="sp-date">
          <button className="btn icon" onClick={() => props.onShift(stepShift(ref, -1))} aria-label="เวรก่อนหน้า">‹</button>
          <label className="sp-date-input">
            <span className="muted small">วันที่</span>
            <input
              type="date"
              value={ref.date}
              onChange={(e) => e.target.value && props.onShift({ ...ref, date: e.target.value })}
            />
            <b>{thaiDate(ref.date)}</b>
          </label>
          <button
            className="btn icon"
            onClick={() => props.onShift(stepShift(ref, 1))}
            disabled={status === "active" || status === "future"}
            aria-label="เวรถัดไป"
          >›</button>
        </div>

        <div className="sp-shifts" role="group" aria-label="เลือกเวร">
          {SHIFT_ORDER.map((k) => (
            <button
              key={k}
              className={`sp-shift s-${k}`}
              aria-pressed={ref.shift === k}
              onClick={() => props.onShift({ ...ref, shift: k })}
            >
              <span className="ic" aria-hidden="true">{SHIFT_INFO[k].icon}</span>
              <span className="nm">{SHIFT_INFO[k].name}</span>
              <span className="tm">{SHIFT_INFO[k].time}</span>
            </button>
          ))}
        </div>

        <div className="sp-actions">
          {!isNow && (
            <button className="btn" onClick={() => props.onShift(currentShift())}>⟲ เวรปัจจุบัน</button>
          )}
          <button className="btn" onClick={props.onReload} disabled={props.loading}>⟳ รีเฟรช</button>
          {props.onNotify && (
            <button className="btn" onClick={props.onNotify} title="ส่งสรุปเวรเข้า LINE ผ่าน MOPH Notify">📣 แจ้งสรุปเวร</button>
          )}
          <button className="btn primary" onClick={() => window.print()}>🖨 พิมพ์สรุปส่งเวร</button>
        </div>
      </section>

      {/* ---------- หัวรายงาน ---------- */}
      <div className="shift-title">
        <div>
          <h2>
            {info.name} <span className="muted">· {thaiDate(ref.date)} · {info.time} น.</span>
          </h2>
          <div className="small muted">
            {status === "active" && (
              <span className="live"><i />กำลังอยู่ในเวร{props.autoRefresh ? " · อัปเดตอัตโนมัติทุก 5 นาที" : ""}</span>
            )}
            {status === "past" && "เวรสิ้นสุดแล้ว"}
            {status === "future" && "ยังไม่ถึงเวรนี้"}
            {props.loadedAt && ` · ข้อมูล ณ ${props.loadedAt.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })} น.`}
          </div>
        </div>
      </div>

      {props.visits === null ? (
        <div className="loading"><div className="spinner" />กำลังดึงข้อมูล…</div>
      ) : (
        <div style={{ opacity: props.loading ? 0.55 : 1, transition: "opacity .2s" }}>
          {/* ---------- ตัวเลขหลัก ---------- */}
          <div className="grid kpis shift-kpis">
            <Big hero label="ผู้ป่วยในเวร" value={rows.length} foot={`${fmt(s.uniquePatients)} คน`} />
            <Big label="วิกฤต / ฉุกเฉิน" sub="ระดับ 1–2" value={critical} tone={critical ? "red" : undefined} foot={pct(critical, rows.length)} onClick={() => setFilter("critical")} />
            <Big label="รอจำหน่าย" sub="ยังไม่บันทึกผล" value={pending.length} tone={pending.length ? "amber" : undefined} onClick={() => setFilter("pending")} />
            <Big label="Admit" value={s.admitted} foot={pct(s.admitted, rows.length)} onClick={() => setFilter("admit")} />
            <Big label="ส่งต่อ" value={s.referred} foot={`${pct(s.referred, rows.length)} · รับส่งต่อ ${fmt(referIn)}`} onClick={() => setFilter("refer")} />
            {emsCount !== null && <Big label="ออก EMS" value={emsCount} foot="ครั้งในเวรนี้" />}
            <Big label="เสียชีวิต" value={deaths} tone={deaths ? "red" : undefined} />
          </div>

          <div className="grid shift-grid">
            {/* คัดกรอง */}
            <section className="card">
              <div className="card-head"><h3>ระดับคัดกรอง</h3>{s.triageUnknown > 0 && <span className="sub">ไม่ระบุ {fmt(s.triageUnknown)}</span>}</div>
              <div className="tri-list">
                {s.triage.map((t) => (
                  <div key={t.key} className="tri-row" style={{ ["--c" as string]: `var(--triage-${t.key})` }}>
                    <span className={`badge l${t.key}`}>{t.key}</span>
                    <span className="nm">{t.label}</span>
                    <span className="bar"><i style={{ width: rows.length ? `${(t.count / rows.length) * 100}%` : 0 }} /></span>
                    <b className="num">{fmt(t.count)}</b>
                  </div>
                ))}
              </div>
            </section>

            {/* รายชั่วโมง */}
            <section className="card">
              <div className="card-head"><h3>ผู้ป่วยรายชั่วโมง</h3><span className="sub">{info.time} น.</span></div>
              <VBars data={hourly} xKey="label" yKey="count" height={170} xFormat={(v) => v.slice(0, 2)} tipTitle={(v) => `${v}–${v.slice(0, 2)}:59 น.`} color={th["--series-1"]} />
              <div className="mini-stats">
                {s.emergencyType.slice(0, 3).map((e) => (
                  <span key={e.key}>{e.label} <b className="num">{fmt(e.count)}</b></span>
                ))}
              </div>
            </section>

            {/* ต้องติดตาม */}
            <section className="card watch">
              <div className="card-head"><h3>ต้องติดตาม / ส่งต่อเวร</h3><span className="sub">ระดับ 1–2 · ยังไม่จำหน่าย · รอเกินเกณฑ์</span></div>
              {watch.length === 0 ? (
                <div className="empty-ok">✓ ไม่มีผู้ป่วยค้างติดตาม</div>
              ) : (
                <ul>
                  {watch.slice(0, 8).map((v) => (
                    <li key={v.vn}>
                      <span className="num t">{v.vsttime?.slice(0, 5) ?? "--:--"}</span>
                      {v.triage_level ? (
                        <span className={`badge l${v.triage_level}`} style={{ ["--c" as string]: `var(--triage-${v.triage_level}, var(--triage-5))` }}>{v.triage_level}</span>
                      ) : <span className="badge none" title="ไม่ระบุระดับ">-</span>}
                      <span className="who">
                        {[v.fname, v.lname].filter(Boolean).join(" ") || v.hn}
                        <small>HN {v.hn}{v.pdx ? ` · ${v.pdx}` : ""}</small>
                      </span>
                      <WatchTag v={v} nowMin={nowMin} />
                    </li>
                  ))}
                  {watch.length > 8 && (
                    <li className="more"><button className="link" onClick={() => setFilter("pending")}>ดูทั้งหมด {fmt(watch.length)} ราย ↓</button></li>
                  )}
                </ul>
              )}
            </section>
          </div>

          {/* ---------- อัตรากำลัง ---------- */}
          <div style={{ marginTop: 14 }}>
            <ShiftStaffCard ds={props.ds} rows={rows} dayVisits={props.visits ?? []} emsRuns={props.emsRuns} date={ref.date} shift={ref.shift} emsCount={emsCount} reloadKey={props.loadedAt} />
          </div>

          {/* ---------- ระยะเวลารอคอย ---------- */}
          <div style={{ marginTop: 14 }}>
            <WaitTimes
              rows={rows}
              doctorColumn={props.timeColumns?.doctor ?? null}
              triageColumn={props.timeColumns?.triage ?? null}
              waitingOver={waitingOver}
              onConfigure={props.onConfigureTime}
            />
          </div>

          {/* ---------- รายชื่อผู้ป่วยในเวร ---------- */}
          <section className="card" style={{ marginTop: 14 }}>
            <div className="card-head">
              <h3>รายชื่อผู้ป่วยในเวร</h3>
              <span className="sub no-print">{fmt(shown.length)} ราย</span>
              <span className="sub print-only">{fmt(rows.length)} ราย</span>
              <div className="chips right no-print">
                {FILTERS.map((f) => (
                  <button key={f.key} className="chip" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
                    {f.label} <span className="num">{fmt(rows.filter(f.test).length)}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="table-wrap">
              <table className="data big">
                <thead>
                  <tr><th>เวลา</th><th>ผู้ป่วย</th><th>อายุ/เพศ</th><th>คัดกรอง</th><th>รอพบแพทย์</th><th>การวินิจฉัย</th><th>ผล</th></tr>
                </thead>
                <tbody>
                  {rows.map((v) => (
                    <tr key={v.vn} className={`${isPending(v) ? "pending" : ""} ${filterTest(v) ? "" : "filtered-out"}`}>
                      <td className="num"><b>{v.vsttime?.slice(0, 5) ?? "-"}</b></td>
                      <td>
                        {[v.fname, v.lname].filter(Boolean).join(" ") || "-"}
                        <div className="muted small num">HN {v.hn} · {v.pttype_name ?? v.pttype ?? ""}</div>
                      </td>
                      <td>{v.age_y ?? "-"} ปี · {sexLabel(v.sex)}</td>
                      <td>
                        {v.triage_level ? (
                          <span className="tri-chip" style={{ ["--c" as string]: `var(--triage-${v.triage_level}, var(--triage-5))` }}><i />{v.triage_level} {v.triage_name ?? ""}</span>
                        ) : <span className="muted">-</span>}
                        {v.emergency_type_name && <div className="muted small">{v.emergency_type_name}</div>}
                      </td>
                      <td><WaitBadge v={v} nowMin={nowMin} /></td>
                      <td style={{ whiteSpace: "normal", minWidth: 180 }}>
                        {v.pdx ? <><b>{v.pdx}</b> <span className="muted small">{v.pdx_name}</span></> : <span className="muted">-</span>}
                      </td>
                      <td>
                        {isPending(v) ? <span className="tag amber">รอจำหน่าย</span> : (
                          <>
                            {v.dch_type_name ?? ""}
                            {v.an && <div className="muted small">AN {v.an}</div>}
                            {!!v.refer_out && <div className="muted small">ส่งต่อ{v.refer_hosp_name ? ` → ${v.refer_hosp_name}` : ""}</div>}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!shown.length && (
                    <tr className="no-print"><td colSpan={7} className="muted" style={{ textAlign: "center", padding: 28 }}>
                      {status === "future" ? "ยังไม่ถึงเวรนี้" : "ไม่มีผู้ป่วยในรายการนี้"}
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* ---------- ลายมือชื่อ (เฉพาะตอนพิมพ์) ---------- */}
          <div className="print-only sign">
            <div>ผู้ส่งเวร ........................................<br />({props.userName})</div>
            <div>ผู้รับเวร ........................................<br />(........................................)</div>
            <div className="small muted">พิมพ์เมื่อ {new Date().toLocaleString("th-TH")}</div>
          </div>
        </div>
      )}
    </div>
  );
}

function Big(p: { label: string; sub?: string; value: number; foot?: string; hero?: boolean; tone?: "red" | "amber"; onClick?: () => void }) {
  const cls = `card kpi big ${p.hero ? "hero brand" : ""} ${p.tone ? `tone-${p.tone}` : ""} ${p.onClick ? "clickable" : ""}`;
  const body = (
    <>
      <div className="label">{p.label}{p.sub && <span className="lsub"> · {p.sub}</span>}</div>
      <div className="value num">{fmt(p.value)}</div>
      {p.foot && <div className="foot">{p.foot}</div>}
    </>
  );
  return p.onClick ? (
    <button type="button" className={cls} onClick={p.onClick} title="กดเพื่อดูรายชื่อ">{body}</button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function WatchTag({ v, nowMin }: { v: ErVisit; nowMin: number | null }) {
  const w = waitState(v, nowMin);
  if (w.state === "waiting-over") {
    return <span className="tag red">รอ {w.minutes}/{w.target} นาที</span>;
  }
  return <span className={`tag ${isPending(v) ? "amber" : ""}`}>{isPending(v) ? "รอจำหน่าย" : v.dch_type_name ?? (v.an ? "Admit" : "")}</span>;
}
