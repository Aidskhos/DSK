import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandDeco, ConnectPage } from "./components/ConnectPage";
import { Overview } from "./components/Overview";
import { PatientList } from "./components/PatientList";
import { SchemaCheck } from "./components/SchemaCheck";
import { fmt } from "./components/charts";
import { connectBms, connectDemo, explainError, type ErDataSource, type FetchResult } from "./lib/dataSource";
import { PRESET_LABEL, presetRange, validRange, type Preset } from "./lib/dateRange";
import { MAX_ROWS } from "./lib/erQuery";
import { summarize, thaiDate } from "./lib/report";
import { findSessionId, forgetSessionId, isDemoRequested, rememberSessionId } from "./lib/session";
import type { DateRange } from "./lib/types";

type Tab = "overview" | "list" | "schema";

export default function App() {
  const [ds, setDs] = useState<ErDataSource | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState("");
  const initialId = useRef(findSessionId() ?? "");

  const connect = useCallback(async (id: string) => {
    setConnecting(true);
    setConnectError("");
    try {
      const source = await connectBms(id);
      rememberSessionId(id);
      setDs(source);
    } catch (e) {
      forgetSessionId();
      setConnectError(explainError(e));
    } finally {
      setConnecting(false);
    }
  }, []);

  // เชื่อมต่ออัตโนมัติเมื่อเปิดจาก HOSxP (มี session id) หรือ ?demo=1
  useEffect(() => {
    if (isDemoRequested()) setDs(connectDemo());
    else if (initialId.current) void connect(initialId.current);
  }, [connect]);

  if (!ds) {
    if (connecting && !connectError) {
      return <div className="loading" style={{ minHeight: "100vh" }}><div className="spinner" />กำลังเชื่อมต่อ BMS Session…</div>;
    }
    return (
      <ConnectPage
        initialId={initialId.current}
        busy={connecting}
        error={connectError}
        onConnect={connect}
        onDemo={() => setDs(connectDemo())}
      />
    );
  }

  return (
    <Report
      ds={ds}
      onLogout={() => {
        forgetSessionId();
        initialId.current = "";
        setDs(null);
      }}
    />
  );
}

function Report({ ds, onLogout }: { ds: ErDataSource; onLogout: () => void }) {
  const [preset, setPreset] = useState<Preset>("today");
  const [range, setRange] = useState<DateRange>(() => presetRange("today"));
  const [draft, setDraft] = useState<DateRange>(range);
  const [tab, setTab] = useState<Tab>("overview");
  const [data, setData] = useState<FetchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const reqId = useRef(0);

  const load = useCallback(async (r: DateRange) => {
    const id = ++reqId.current;
    setLoading(true);
    setError("");
    setProgress(0);
    try {
      const res = await ds.fetchVisits(r, (n) => id === reqId.current && setProgress(n));
      if (id !== reqId.current) return;
      setData(res);
      setLoadedAt(new Date());
    } catch (e) {
      if (id === reqId.current) setError(explainError(e));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [ds]);

  useEffect(() => {
    void load(range);
  }, [range, load]);

  const summary = useMemo(() => (data ? summarize(data.visits, range.from, range.to) : null), [data, range]);

  const choose = (p: Exclude<Preset, "custom">) => {
    setPreset(p);
    const r = presetRange(p);
    setDraft(r);
    setRange(r);
  };

  const rangeText = range.from === range.to ? thaiDate(range.from) : `${thaiDate(range.from)} – ${thaiDate(range.to)}`;
  const { info } = ds;

  return (
    <>
      <header className="topbar brand">
        <BrandDeco />
        <div className="logo-tile"><img src="./dsk-logo.png" alt="" /></div>
        <div>
          <h1>รายงาน<span className="hl">ห้องฉุกเฉิน (ER)</span></h1>
          <div className="sub">{info.hospitalName || `รหัสหน่วยบริการ ${info.hospitalCode}`}</div>
        </div>
        <span className={`pill ${info.mode === "demo" ? "demo" : ""}`}>
          <span className="dot" />
          {info.mode === "demo" ? "โหมดสาธิต · ข้อมูลจำลอง" : `เชื่อมต่อแล้ว · ${info.databaseType}`}
        </span>
        <div className="spacer" />
        <div className="who">
          <div>{info.userName}</div>
          <div className="meta">{info.hospitalCode}{info.version !== "-" ? ` · HOSxP ${info.version}` : ""}</div>
        </div>
        <button className="btn ghost sm no-print" onClick={() => window.print()}>🖨 พิมพ์</button>
        <button className="btn ghost sm no-print" onClick={onLogout}>ออกจากระบบ</button>
      </header>

      <main>
        <div className="print-only">
          <h2 style={{ margin: "0 0 4px" }}>รายงานห้องฉุกเฉิน — {info.hospitalName || info.hospitalCode}</h2>
          <div className="muted small">ช่วงวันที่ {rangeText} · พิมพ์เมื่อ {new Date().toLocaleString("th-TH")}</div>
        </div>

        <div className="toolbar glass">
          <div className="group" role="group" aria-label="ช่วงวันที่">
            {(Object.keys(PRESET_LABEL) as Exclude<Preset, "custom">[]).map((p) => (
              <button key={p} className="seg" aria-pressed={preset === p} onClick={() => choose(p)}>
                {PRESET_LABEL[p]}
              </button>
            ))}
          </div>
          <form
            className="group"
            style={{ alignItems: "center" }}
            onSubmit={(e) => {
              e.preventDefault();
              if (validRange(draft)) {
                setPreset("custom");
                setRange({ ...draft });
              }
            }}
          >
            <input type="date" value={draft.from} max={draft.to} onChange={(e) => setDraft({ ...draft, from: e.target.value })} aria-label="ตั้งแต่วันที่" />
            <span className="muted">ถึง</span>
            <input type="date" value={draft.to} min={draft.from} onChange={(e) => setDraft({ ...draft, to: e.target.value })} aria-label="ถึงวันที่" />
            <button className="btn primary sm" type="submit" disabled={!validRange(draft)}>แสดง</button>
          </form>
          <button className="btn sm" onClick={() => load(range)} disabled={loading} title="โหลดข้อมูลใหม่">⟳ รีเฟรช</button>
          <span className="range-label">{rangeText}</span>
        </div>

        <div className="tabs glass no-print" role="tablist">
          <button className="tab" role="tab" aria-selected={tab === "overview"} onClick={() => setTab("overview")}>ภาพรวม</button>
          <button className="tab" role="tab" aria-selected={tab === "list"} onClick={() => setTab("list")}>
            รายชื่อผู้ป่วย{data ? ` (${fmt(data.visits.length)})` : ""}
          </button>
          <button className="tab" role="tab" aria-selected={tab === "schema"} onClick={() => setTab("schema")}>ตรวจสอบฐานข้อมูล</button>
        </div>

        {info.mode === "demo" && (
          <div className="banner warn">โหมดสาธิต: ตัวเลขทั้งหมดเป็นข้อมูลจำลอง ไม่ใช่ข้อมูลผู้ป่วยจริง</div>
        )}
        {error && (
          <div className="banner err">
            {error} <button className="btn sm" onClick={() => load(range)}>ลองใหม่</button>
          </div>
        )}
        {data?.truncated && (
          <div className="banner warn">ข้อมูลเกิน {fmt(MAX_ROWS)} รายการ แสดงเฉพาะ {fmt(MAX_ROWS)} รายการแรก — กรุณาเลือกช่วงวันที่ให้สั้นลง</div>
        )}
        {data && data.missing.length > 0 && tab === "overview" && (
          <div className="banner info small">
            บางข้อมูลไม่พบในฐานข้อมูลนี้และแสดงเป็น "ไม่ระบุ": {data.missing.join(", ")} (ดูรายละเอียดที่แท็บ "ตรวจสอบฐานข้อมูล")
          </div>
        )}

        {tab === "schema" ? (
          <SchemaCheck ds={ds} lastSql={data?.sql ?? ""} missing={data?.missing ?? []} />
        ) : loading && !data ? (
          <div className="loading"><div className="spinner" />กำลังดึงข้อมูล… {progress ? `${fmt(progress)} รายการ` : ""}</div>
        ) : data && summary ? (
          <div style={{ opacity: loading ? 0.55 : 1, transition: "opacity .2s" }}>
            {tab === "overview" ? (
              <Overview s={summary} />
            ) : (
              <PatientList visits={data.visits} filename={`er-report_${range.from}_${range.to}.csv`} />
            )}
          </div>
        ) : null}

        {loadedAt && (
          <p className="footer-note">
            ข้อมูล ณ {loadedAt.toLocaleTimeString("th-TH")} น. · แหล่งข้อมูล: HOSxP (er_regist, ovst) · © 2569 โรงพยาบาลดอยสะเก็ด
          </p>
        )}
      </main>
    </>
  );
}
