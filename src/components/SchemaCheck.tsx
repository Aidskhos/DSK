import { useEffect, useState } from "react";
import type { ErDataSource } from "../lib/dataSource";
import { explainError, getTimeConfig, setTimeConfig } from "../lib/dataSource";
import {
  ER_TABLES,
  REQUIRED_TABLES,
  TIME_CANDIDATES,
  TIME_KIND_LABEL,
  TIME_TABLES,
  type TimeConfig,
  type TimeKind,
} from "../lib/erQuery";
import type { SchemaMap } from "../lib/types";

/** คอลัมน์ที่รายงานใช้ในแต่ละตาราง */
const USED: Record<string, string[]> = {
  er_regist: ["vn", "er_emergency_type", "er_emergency_level_id", "er_pt_type", "er_dch_type", "(คอลัมน์เวลา — ดูด้านล่าง)"],
  ovst: ["vn", "hn", "vstdate", "vsttime", "an", "pttype"],
  patient: ["hn", "fname", "lname", "sex"],
  vn_stat: ["vn", "age_y", "pdx"],
  pttype: ["pttype", "name"],
  er_emergency_type: ["er_emergency_type", "name"],
  er_emergency_level: ["er_emergency_level_id", "er_emergency_level_name"],
  er_pt_type: ["er_pt_type", "name"],
  er_dch_type: ["er_dch_type", "name"],
  icd101: ["code", "name"],
  referout: ["vn", "refer_hospcode", "rfrcs", "refer_time"],
  referin: ["vn", "refer_hospcode"],
  hospcode: ["hospcode", "name"],
  rfrcs: ["rfrcs", "name"],
};

export function SchemaCheck({ ds, lastSql, missing, timeColumns, onTimeConfigChanged }: {
  ds: ErDataSource;
  lastSql: string;
  missing: string[];
  timeColumns: Record<TimeKind, string | null> | null;
  onTimeConfigChanged: () => void;
}) {
  const [schema, setSchema] = useState<SchemaMap | null>(null);
  const [err, setErr] = useState("");
  const [sql, setSql] = useState("SELECT * FROM er_regist ORDER BY vn DESC LIMIT 20");
  const [result, setResult] = useState<Record<string, unknown>[] | null>(null);
  const [sqlErr, setSqlErr] = useState("");
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (ds.info.mode === "demo") return;
    ds.inspectSchema().then(setSchema, (e) => setErr(explainError(e)));
  }, [ds]);

  const run = async () => {
    setRunning(true);
    setSqlErr("");
    setResult(null);
    try {
      setResult(await ds.runSql(sql));
    } catch (e) {
      setSqlErr(explainError(e));
    } finally {
      setRunning(false);
    }
  };

  if (ds.info.mode === "demo") {
    return <div className="banner info">โหมดสาธิตไม่ได้เชื่อมฐานข้อมูล HOSxP — เปิดจาก HOSxP พร้อม BMS Session ID เพื่อใช้หน้านี้</div>;
  }

  const cols = result?.length ? Object.keys(result[0]) : [];

  return (
    <div className="grid" style={{ gap: 12 }}>
      <section className="card">
        <div className="card-head">
          <h3>ตรวจสอบโครงสร้างตาราง HOSxP</h3>
          <span className="sub">{ds.info.databaseType} · {ds.info.databaseName}</span>
        </div>
        {err && <div className="banner err">{err}</div>}
        {!schema && !err && <div className="loading"><div className="spinner" />กำลังตรวจสอบ…</div>}
        {schema && (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>ตาราง</th><th>สถานะ</th><th>คอลัมน์ที่รายงานใช้</th></tr></thead>
              <tbody>
                {ER_TABLES.map((t) => {
                  const found = schema[t];
                  const req = (REQUIRED_TABLES as readonly string[]).includes(t);
                  return (
                    <tr key={t}>
                      <td><code>{t}</code>{req && <span className="muted small"> (บังคับ)</span>}</td>
                      <td>{found ? <span className="ok">✓ พบ ({found.size} คอลัมน์)</span> : <span className="bad">✗ ไม่พบ</span>}</td>
                      <td style={{ whiteSpace: "normal" }}>
                        {(USED[t] ?? []).map((c) => (
                          c.startsWith("(") ? (
                            <span key={c} className="muted small">{c}</span>
                          ) : (
                            <span key={c} style={{ marginRight: 10 }} className={found?.has(c) ? "" : "muted"}>
                              {found?.has(c) ? "✓" : "–"} {c}
                            </span>
                          )
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {missing.length > 0 && (
          <p className="small muted">ข้อมูลที่ไม่พบและแสดงเป็น "ไม่ระบุ": {missing.join(", ")}</p>
        )}
      </section>

      {schema && <TimeSettings schema={schema} timeColumns={timeColumns} onSaved={onTimeConfigChanged} />}

      <section className="card">
        <div className="card-head"><h3>SQL ที่รายงานใช้ (หน้าแรก)</h3><span className="sub">พารามิเตอร์ :d1, :d2 = ช่วงวันที่</span></div>
        <pre className="sql">{lastSql || "— ยังไม่ได้ดึงข้อมูล —"}</pre>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>ทดสอบคำสั่ง SQL</h3>
          <span className="sub">อ่านอย่างเดียว (SELECT / SHOW / DESCRIBE / WITH) — เซิร์ฟเวอร์ปฏิเสธคำสั่งเขียนข้อมูล</span>
        </div>
        <textarea className="sql" value={sql} onChange={(e) => setSql(e.target.value)} spellCheck={false} />
        <div style={{ marginTop: 8 }}>
          <button className="btn primary" onClick={run} disabled={running || !sql.trim()}>{running ? "กำลังรัน…" : "▶ รัน"}</button>
        </div>
        {sqlErr && <div className="banner err" style={{ marginTop: 8 }}>{sqlErr}</div>}
        {result && (
          <div className="table-wrap" style={{ marginTop: 8, maxHeight: 360 }}>
            <table className="data">
              <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>
                {result.slice(0, 200).map((r, i) => (
                  <tr key={i}>{cols.map((c) => <td key={c}>{r[c] === null ? <span className="muted">NULL</span> : String(r[c])}</td>)}</tr>
                ))}
                {!result.length && <tr><td className="muted">ไม่มีแถว</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

const KINDS: TimeKind[] = ["arrival", "triage", "doctor"];

/** เลือกคอลัมน์เวลาที่ใช้คำนวณระยะเวลารอคอย (บันทึกในเบราว์เซอร์นี้) */
function TimeSettings({ schema, timeColumns, onSaved }: {
  schema: SchemaMap;
  timeColumns: Record<TimeKind, string | null> | null;
  onSaved: () => void;
}) {
  const [cfg, setCfg] = useState<TimeConfig>(() => getTimeConfig());
  const [saved, setSaved] = useState(false);
  const options = (Object.keys(TIME_TABLES) as (keyof typeof TIME_TABLES)[]).flatMap((t) =>
    [...(schema[t] ?? [])].sort().map((c) => `${t}.${c}`),
  );

  const save = () => {
    setTimeConfig(cfg);
    setSaved(true);
    onSaved();
  };

  return (
    <section className="card">
      <div className="card-head">
        <h3>คอลัมน์เวลาสำหรับระยะเวลารอคอย</h3>
        <span className="sub">ชื่อคอลัมน์ต่างกันตามรุ่น HOSxP — "อัตโนมัติ" จะค้นหาจากชื่อที่พบบ่อย</span>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>เวลา</th><th>ใช้คอลัมน์</th><th>ที่ใช้อยู่ขณะนี้</th><th>ชื่อที่ค้นหาอัตโนมัติ</th></tr></thead>
          <tbody>
            {KINDS.map((k) => (
              <tr key={k}>
                <td><b>{TIME_KIND_LABEL[k]}</b></td>
                <td>
                  <select
                    value={cfg[k]}
                    onChange={(e) => { setCfg({ ...cfg, [k]: e.target.value }); setSaved(false); }}
                    aria-label={`คอลัมน์${TIME_KIND_LABEL[k]}`}
                  >
                    <option value="auto">อัตโนมัติ</option>
                    <option value="none">ไม่ใช้</option>
                    {options.map((o) => <option key={o} value={o}>{o}</option>)}
                    {cfg[k] !== "auto" && cfg[k] !== "none" && !options.includes(cfg[k]) && (
                      <option value={cfg[k]}>{cfg[k]} (ไม่พบ)</option>
                    )}
                  </select>
                </td>
                <td>
                  {timeColumns === null ? <span className="muted">-</span>
                    : timeColumns[k] ? <code>{timeColumns[k]}</code>
                    : <span className="bad">ไม่พบ{k === "arrival" ? " (ใช้ ovst.vsttime)" : ""}</span>}
                </td>
                <td className="muted small" style={{ whiteSpace: "normal" }}>
                  {TIME_CANDIDATES[k].map(([t, c]) => `${t}.${c}`).join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center" }}>
        <button className="btn primary" onClick={save}>บันทึกและโหลดข้อมูลใหม่</button>
        <button className="btn" onClick={() => { setCfg({ arrival: "auto", triage: "auto", doctor: "auto" }); setSaved(false); }}>คืนค่าอัตโนมัติ</button>
        {saved && <span className="ok small">✓ บันทึกแล้ว</span>}
      </div>
      <p className="muted small" style={{ marginBottom: 0 }}>
        เวลารอพบแพทย์ = เวลาพบแพทย์ − เวลาคัดกรอง (ถ้าไม่มีเวลาคัดกรอง ใช้เวลามาถึง) · เวลาคัดกรอง = เวลาคัดกรอง − เวลามาถึง ·
        รองรับทั้งคอลัมน์ชนิดเวลา (time) และวันเวลา (datetime)
      </p>
    </section>
  );
}
