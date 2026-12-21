import { useMemo } from "react";
import { TRIAGE_DEFAULT_NAME } from "../lib/report";
import type { ErVisit } from "../lib/types";
import {
  fmtMin,
  summarizeWait,
  TRIAGE_TARGET_MIN,
  WAIT_TARGET,
  waitState,
  type WaitState,
} from "../lib/waitTime";
import { fmt, pct } from "./charts";

/** แถบรายละเอียดระยะเวลารอคอย (ใช้ทั้งรายงานเวรและรายงานช่วงวันที่) */
export function WaitTimes(props: {
  rows: ErVisit[];
  doctorColumn: string | null;
  triageColumn: string | null;
  /** จำนวนผู้ป่วยที่ยังรอพบแพทย์เกินเกณฑ์ ณ ขณะนี้ (เฉพาะเวรปัจจุบัน) */
  waitingOver?: number;
  onConfigure?: () => void;
}) {
  const w = useMemo(() => summarizeWait(props.rows), [props.rows]);
  const noDoctor = !props.doctorColumn;

  return (
    <section className="card wait-panel">
      <div className="card-head">
        <h3>ระยะเวลารอคอย</h3>
        <span className="sub">คัดกรองภายใน {TRIAGE_TARGET_MIN} นาที · รอพบแพทย์นับจากเวลาคัดกรอง</span>
      </div>

      {/* เกณฑ์ */}
      <div className="wait-legend">
        <div className="wl-triage">
          <b>คัดกรองแรกรับ</b> พยาบาลจุดคัดกรองประเมินอาการภายใน <b>{TRIAGE_TARGET_MIN} นาที</b>
        </div>
        {Object.entries(WAIT_TARGET).map(([lv, t]) => (
          <div key={lv} className="wl-item" style={{ ["--c" as string]: `var(--triage-${lv})` }}>
            <span className={`badge l${lv}`}>{lv}</span>
            <span>
              <b>สี{t.color}</b> {t.name}
              <small>{t.text}</small>
            </span>
          </div>
        ))}
      </div>

      {noDoctor && (
        <div className="banner warn" style={{ margin: "10px 0 0" }}>
          ไม่พบคอลัมน์ <b>เวลาพบแพทย์</b> ในฐานข้อมูล จึงคำนวณการรอพบแพทย์ไม่ได้
          {props.onConfigure && (
            <> — <button className="link" onClick={props.onConfigure}>ตั้งค่าคอลัมน์เวลา</button></>
          )}
        </div>
      )}

      {/* สรุป */}
      <div className="wait-tiles">
        <Tile
          label="คัดกรองภายใน 4 นาที"
          value={w.triage.measured ? pct(w.triage.met, w.triage.measured) : "-"}
          foot={
            props.triageColumn
              ? `${fmt(w.triage.met)}/${fmt(w.triage.measured)} ราย · ค่ากลาง ${fmtMin(w.triage.median)}`
              : "ไม่มีข้อมูลเวลาคัดกรอง"
          }
          tone={w.triage.measured && w.triage.met / w.triage.measured < 0.8 ? "warn" : undefined}
        />
        <Tile
          label="พบแพทย์ตามเกณฑ์"
          value={w.measured ? pct(w.met, w.measured) : "-"}
          foot={w.measured ? `${fmt(w.met)}/${fmt(w.measured)} ราย` : "ยังไม่มีข้อมูล"}
          tone={w.measured && w.met / w.measured < 0.8 ? "warn" : undefined}
        />
        <Tile label="ค่ากลางรอพบแพทย์" value={fmtMin(w.median)} foot="median ทุกระดับ" />
        <Tile
          label="พบแพทย์เกินเกณฑ์"
          value={fmt(w.measured - w.met)}
          foot="ราย"
          tone={w.measured - w.met > 0 ? "bad" : undefined}
        />
        {props.waitingOver !== undefined && (
          <Tile
            label="กำลังรอเกินเกณฑ์"
            value={fmt(props.waitingOver)}
            foot="ยังไม่พบแพทย์ ณ ขณะนี้"
            tone={props.waitingOver > 0 ? "bad" : undefined}
          />
        )}
      </div>

      {/* รายระดับ */}
      <div className="table-wrap" style={{ marginTop: 12 }}>
        <table className="data wait-table">
          <thead>
            <tr>
              <th>ระดับ</th>
              <th className="r">เกณฑ์</th>
              <th className="r">ผู้ป่วย</th>
              <th className="r">มีเวลาพบแพทย์</th>
              <th className="r">ค่ากลาง</th>
              <th className="r">90% ภายใน</th>
              <th className="r">นานสุด</th>
              <th style={{ minWidth: 180 }}>ตามเกณฑ์</th>
              <th className="r">เกินเกณฑ์</th>
            </tr>
          </thead>
          <tbody>
            {w.levels.map((l) => {
              const rate = l.measured ? l.met / l.measured : null;
              return (
                <tr key={l.level}>
                  <td>
                    <span className="tri-chip" style={{ ["--c" as string]: `var(--triage-${l.level})` }}>
                      <span className={`badge l${l.level}`}>{l.level}</span>
                      {TRIAGE_DEFAULT_NAME[l.level]}
                    </span>
                  </td>
                  <td className="r">{l.target === 0 ? "ทันที" : `≤ ${l.target} นาที`}</td>
                  <td className="r">{fmt(l.total)}</td>
                  <td className="r">{fmt(l.measured)}</td>
                  <td className="r">{fmtMin(l.median)}</td>
                  <td className="r">{fmtMin(l.p90)}</td>
                  <td className="r">{fmtMin(l.max)}</td>
                  <td>
                    {rate === null ? (
                      <span className="muted">-</span>
                    ) : (
                      <span className="rate">
                        <span className="rate-bar"><i style={{ width: `${rate * 100}%` }} /></span>
                        <b className="num">{(rate * 100).toFixed(0)}%</b>
                      </span>
                    )}
                  </td>
                  <td className={`r ${l.over ? "bad" : ""}`}>{fmt(l.over)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small" style={{ margin: "8px 0 0" }}>
        นับเฉพาะผู้ป่วยที่มีทั้งเวลาเริ่มรอและเวลาพบแพทย์ · เวลาที่บันทึกผิดลำดับหรือห่างเกิน 24 ชม. จะไม่นำมาคิด
        {props.doctorColumn && ` · เวลาพบแพทย์จาก ${props.doctorColumn}`}
        {props.triageColumn && ` · เวลาคัดกรองจาก ${props.triageColumn}`}
      </p>
    </section>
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

/** ป้ายแสดงเวลารอของผู้ป่วยหนึ่งราย */
export function WaitBadge({ v, nowMin }: { v: ErVisit; nowMin: number | null }) {
  const { state, minutes, target } = waitState(v, nowMin);
  if (state === "unknown" && minutes === null) return <span className="muted">-</span>;
  const label: Record<WaitState, string> = {
    met: "ตามเกณฑ์",
    over: "เกินเกณฑ์",
    waiting: "กำลังรอ",
    "waiting-over": "รอเกินเกณฑ์",
    unknown: "",
  };
  return (
    <span className={`wait-badge ${state}`} title={target !== null ? `เกณฑ์ ${target === 0 ? "ทันที" : `${target} นาที`}` : ""}>
      {state === "met" ? "✓" : state === "over" || state === "waiting-over" ? "!" : "⏱"} {fmtMin(minutes)}
      {label[state] && <small>{label[state]}</small>}
    </span>
  );
}
