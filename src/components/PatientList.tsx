import { useMemo, useState } from "react";
import { sexLabel, thaiDate, toCsv, TRIAGE_DEFAULT_NAME } from "../lib/report";
import type { ErVisit } from "../lib/types";
import { fmt } from "./charts";
import { WaitBadge } from "./WaitTimes";
import { waitState } from "../lib/waitTime";

const PAGE = 100;

export function PatientList({ visits, filename }: { visits: ErVisit[]; filename: string }) {
  const [q, setQ] = useState("");
  const [triage, setTriage] = useState("");
  const [outcome, setOutcome] = useState("");
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return visits
      .filter((v) => {
        if (triage === "none" ? v.triage_level : triage && v.triage_level !== triage) return false;
        if (outcome === "admit" && !v.an) return false;
        if (outcome === "refer" && !v.refer_out) return false;
        if (outcome === "overwait" && waitState(v, null).state !== "over") return false;
        if (!needle) return true;
        return [v.hn, v.vn, v.fname, v.lname, v.pdx, v.pdx_name, v.pttype_name]
          .some((x) => x && x.toLowerCase().includes(needle));
      })
      .sort((a, b) => (b.vstdate + (b.vsttime ?? "")).localeCompare(a.vstdate + (a.vsttime ?? "")));
  }, [visits, q, triage, outcome]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const rows = filtered.slice(cur * PAGE, cur * PAGE + PAGE);

  const download = () => {
    const blob = new Blob([toCsv(filtered)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="card">
      <div className="toolbar no-print" style={{ border: "none", padding: 0 }}>
        <input
          className="field"
          placeholder="ค้นหา HN, VN, ชื่อ, ICD-10, สิทธิ…"
          value={q}
          onChange={(e) => { setQ(e.target.value); setPage(0); }}
          style={{ minWidth: 260 }}
        />
        <select value={triage} onChange={(e) => { setTriage(e.target.value); setPage(0); }} aria-label="ระดับคัดกรอง">
          <option value="">ทุกระดับคัดกรอง</option>
          {Object.entries(TRIAGE_DEFAULT_NAME).map(([k, n]) => <option key={k} value={k}>ระดับ {k} · {n}</option>)}
          <option value="none">ไม่ระบุระดับ</option>
        </select>
        <select value={outcome} onChange={(e) => { setOutcome(e.target.value); setPage(0); }} aria-label="ผลการรักษา">
          <option value="">ทุกผลการรักษา</option>
          <option value="admit">เฉพาะ Admit</option>
          <option value="refer">เฉพาะส่งต่อ</option>
          <option value="overwait">รอพบแพทย์เกินเกณฑ์</option>
        </select>
        <span className="muted small">{fmt(filtered.length)} รายการ</span>
        <button className="btn" style={{ marginLeft: "auto" }} onClick={download} disabled={!filtered.length}>
          ⬇ ส่งออก CSV (Excel)
        </button>
      </div>

      <div className="table-wrap" style={{ marginTop: 10 }}>
        <table className="data">
          <thead>
            <tr>
              <th>วันที่</th><th>เวลา</th><th>HN</th><th>VN</th><th>ชื่อ-สกุล</th><th>เพศ</th><th className="r">อายุ</th>
              <th>คัดกรอง</th><th>รอพบแพทย์</th><th>ประเภท</th><th>Dx หลัก</th><th>สิทธิ</th><th>การจำหน่าย</th><th>AN / ส่งต่อ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((v) => (
              <tr key={v.vn}>
                <td>{thaiDate(v.vstdate)}</td>
                <td className="num">{v.vsttime?.slice(0, 5) ?? "-"}</td>
                <td className="num">{v.hn}</td>
                <td className="num">{v.vn}</td>
                <td>{[v.fname, v.lname].filter(Boolean).join(" ") || "-"}</td>
                <td>{sexLabel(v.sex)}</td>
                <td className="r">{v.age_y ?? "-"}</td>
                <td>
                  {v.triage_level ? (
                    <span className="tri-chip" style={{ ["--c" as string]: `var(--triage-${v.triage_level}, var(--triage-5))` }}>
                      <i />{v.triage_level} {v.triage_name ?? ""}
                    </span>
                  ) : "-"}
                </td>
                <td><WaitBadge v={v} nowMin={null} /></td>
                <td>{v.emergency_type_name ?? "-"}</td>
                <td title={v.pdx_name ?? ""}>{v.pdx ?? "-"}</td>
                <td>{v.pttype_name ?? v.pttype ?? "-"}</td>
                <td>{v.dch_type_name ?? "-"}</td>
                <td>{v.an ? `AN ${v.an}` : v.refer_out ? "ส่งต่อ" : ""}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={14} className="muted" style={{ textAlign: "center", padding: 24 }}>ไม่พบรายการ</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {pages > 1 && (
        <div className="pager no-print">
          <button className="btn sm" disabled={cur === 0} onClick={() => setPage(cur - 1)}>‹ ก่อนหน้า</button>
          <span className="small muted">หน้า {cur + 1} / {pages}</span>
          <button className="btn sm" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>ถัดไป ›</button>
        </div>
      )}
      <p className="muted small" style={{ marginBottom: 0 }}>
        ชื่อ/เลขบัตรอาจถูกปิดบังบางส่วน (เช่น ส***) โดยเซิร์ฟเวอร์ BMS ตามนโยบาย PDPA ซึ่งเป็นพฤติกรรมปกติ
      </p>
    </section>
  );
}
