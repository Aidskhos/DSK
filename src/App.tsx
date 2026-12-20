import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandDeco, ConnectPage } from "./components/ConnectPage";
import { Overview } from "./components/Overview";
import { PatientList } from "./components/PatientList";
import { ReferEms } from "./components/ReferEms";
import { Staffing } from "./components/Staffing";
import { SchemaCheck } from "./components/SchemaCheck";
import { ShiftView } from "./components/ShiftView";
import { NotifyDialog, NotifySettings, NotifyToast, useAutoNotify, useNotifyConfig } from "./components/Notify";
import { shiftFromSearch, type NotifyLogEntry } from "./lib/notify";
import { fmt } from "./components/charts";
import { connectBms, connectDemo, explainError, type ErDataSource, type FetchResult } from "./lib/dataSource";
import { PRESET_LABEL, presetRange, validRange, type Preset } from "./lib/dateRange";
import type { EmsResult } from "./lib/ems";
import { MAX_ROWS } from "./lib/erQuery";
import { summarize, thaiDate } from "./lib/report";
import { currentShift, shiftStatus, type ShiftRef } from "./lib/shift";
import { findSessionId, forgetSessionId, isDemoRequested, rememberSessionId } from "./lib/session";
import type { DateRange } from "./lib/types";

type Tab = "shift" | "overview" | "staff" | "refer" | "list" | "notify" | "schema";
const RANGE_TABS: Tab[] = ["overview", "staff", "refer", "list"];

const NAV: { id: Tab; icon: string; label: string; sub: string }[] = [
  { id: "shift", icon: "🕒", label: "รายงานเวร", sub: "สรุปส่งเวร ณ เวรนี้" },
  { id: "overview", icon: "📊", label: "สรุปตามช่วงวันที่", sub: "แนวโน้ม · ระดับคัดกรอง" },
  { id: "staff", icon: "👩‍⚕️", label: "อัตรากำลัง", sub: "Productivity รายเวร" },
  { id: "refer", icon: "🚑", label: "ส่งต่อ / EMS", sub: "Refer in-out · ออกเหตุ" },
  { id: "list", icon: "📋", label: "รายชื่อผู้ป่วย", sub: "ค้นหา · ส่งออก CSV" },
  { id: "notify", icon: "📣", label: "แจ้งเตือน MOPH", sub: "Notify · Alert หมอพร้อม" },
  { id: "schema", icon: "🛠", label: "ตรวจสอบฐานข้อมูล", sub: "ตาราง · คอลัมน์เวลา" },
];

const NAV_KEY = "er-report.nav-collapsed";
function readNavCollapsed(): boolean {
  try {
    return localStorage.getItem(NAV_KEY) === "1";
  } catch {
    return false;
  }
}
function writeNavCollapsed(v: boolean) {
  try {
    localStorage.setItem(NAV_KEY, v ? "1" : "0");
  } catch {
    /* storage blocked (sandboxed frame) */
  }
}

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

/** ดึงข้อมูล ER ตามช่วงวันที่ (ยกเลิกผลเก่าเมื่อมีการค้นหาใหม่) */
function useVisits(ds: ErDataSource, range: DateRange, enabled: boolean) {
  const [data, setData] = useState<FetchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const reqId = useRef(0);
  const key = `${range.from}|${range.to}`;
  const loadedKey = useRef("");

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError("");
    setProgress(0);
    try {
      const res = await ds.fetchVisits(range, (n) => id === reqId.current && setProgress(n));
      if (id !== reqId.current) return;
      loadedKey.current = key;
      setData(res);
      setLoadedAt(new Date());
    } catch (e) {
      if (id === reqId.current) setError(explainError(e));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [ds, key]);

  useEffect(() => {
    if (enabled && loadedKey.current !== key) void load();
  }, [enabled, key, load]);

  // ข้อมูลของช่วงวันที่อื่นไม่แสดง (กันตัวเลขผิดเวรระหว่างโหลด)
  const current = loadedKey.current === key ? data : null;
  return { data: current, loading, progress, error, loadedAt, reload: load };
}

/** ดึงข้อมูลการออก EMS ตามช่วงวันที่ (ไม่บังคับ — error ไม่กระทบรายงานหลัก) */
function useEms(ds: ErDataSource, range: DateRange, enabled: boolean) {
  const [data, setData] = useState<EmsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const reqId = useRef(0);
  const key = `${range.from}|${range.to}`;
  const loadedKey = useRef("");

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError("");
    try {
      const res = await ds.fetchEms(range);
      if (id !== reqId.current) return;
      loadedKey.current = key;
      setData(res);
    } catch (e) {
      if (id === reqId.current) {
        loadedKey.current = key;
        setData(null);
        setError(explainError(e));
      }
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [ds, key]);

  useEffect(() => {
    if (enabled && loadedKey.current !== key) void load();
  }, [enabled, key, load]);

  return { data: loadedKey.current === key ? data : null, loading, error, reload: load };
}

const AUTO_REFRESH_MS = 5 * 60 * 1000;

function Report({ ds, onLogout }: { ds: ErDataSource; onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>("shift");
  const notify = useNotifyConfig(ds);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [autoEntry, setAutoEntry] = useState<NotifyLogEntry | null>(null);
  useAutoNotify(ds, notify.cfg, setAutoEntry);
  const closeToast = useCallback(() => setAutoEntry(null), []);
  const [navCollapsed, setNavCollapsed] = useState(() => readNavCollapsed());
  const toggleNav = () =>
    setNavCollapsed((c) => {
      writeNavCollapsed(!c);
      return !c;
    });
  const isRangeTab = RANGE_TABS.includes(tab);

  /* ---------- รายงานเวร ---------- */
  // เปิดจากปุ่มบนการ์ดแจ้งเตือน (?shift=2026-12-18.morning) → แสดงเวรนั้น
  const [linkedShift] = useState<ShiftRef | null>(() => {
    const ref = shiftFromSearch(window.location.search);
    return ref && shiftStatus(ref) !== "future" ? ref : null;
  });
  const [shift, setShiftState] = useState<ShiftRef>(() => linkedShift ?? currentShift());
  const [followNow, setFollowNow] = useState(() => !linkedShift || shiftStatus(linkedShift) === "active");
  const setShift = (s: ShiftRef) => {
    const now = currentShift();
    setFollowNow(s.date === now.date && s.shift === now.shift);
    setShiftState(s);
  };
  const shiftRange = useMemo(() => ({ from: shift.date, to: shift.date }), [shift.date]);
  const shiftData = useVisits(ds, shiftRange, tab === "shift");
  const shiftActive = shiftStatus(shift) === "active";
  const shiftEms = useEms(ds, shiftRange, tab === "shift");

  // เวรปัจจุบัน: รีเฟรชอัตโนมัติทุก 5 นาที และเลื่อนไปเวรใหม่เองเมื่อหมดเวร
  useEffect(() => {
    if (tab !== "shift" || !followNow) return;
    const t = window.setInterval(() => {
      const now = currentShift();
      setShiftState((prev) => (prev.date === now.date && prev.shift === now.shift ? prev : now));
      void shiftData.reload();
      void shiftEms.reload();
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(t);
  }, [tab, followNow, shiftData.reload, shiftEms.reload]);

  /* ---------- รายงานช่วงวันที่ ---------- */
  const [preset, setPreset] = useState<Preset>("today");
  const [range, setRange] = useState<DateRange>(() => presetRange("today"));
  const [draft, setDraft] = useState<DateRange>(range);
  const rangeData = useVisits(ds, range, isRangeTab || tab === "schema");
  const rangeEms = useEms(ds, range, tab === "staff" || tab === "refer");
  const summary = useMemo(
    () => (rangeData.data ? summarize(rangeData.data.visits, range.from, range.to) : null),
    [rangeData.data, range],
  );

  const choose = (p: Exclude<Preset, "custom">) => {
    setPreset(p);
    const r = presetRange(p);
    setDraft(r);
    setRange(r);
  };

  const rangeText = range.from === range.to ? thaiDate(range.from) : `${thaiDate(range.from)} – ${thaiDate(range.to)}`;
  const { info } = ds;
  const active = tab === "shift" ? shiftData : rangeData;
  const missing = (shiftData.data ?? rangeData.data)?.missing ?? [];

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
        <button className="btn ghost sm no-print" onClick={onLogout}>ออกจากระบบ</button>
      </header>

      <div className={`layout${navCollapsed ? " nav-collapsed" : ""}`}>
      <nav className="sidenav glass no-print" aria-label="เมนูรายงาน">
        <div className="sidenav-head">
          <span className="sidenav-title">เมนู</span>
          <button
            className="sidenav-toggle"
            onClick={toggleNav}
            aria-label={navCollapsed ? "ขยายเมนู" : "ย่อเมนู"}
            aria-expanded={!navCollapsed}
            title={navCollapsed ? "ขยายเมนู" : "ย่อเมนู"}
          >{navCollapsed ? "»" : "«"}</button>
        </div>
        <div role="tablist" aria-orientation="vertical" className="sidenav-list">
          {NAV.map((n) => (
            <button
              key={n.id}
              className="navitem"
              role="tab"
              aria-selected={tab === n.id}
              onClick={() => setTab(n.id)}
              title={navCollapsed ? n.label : undefined}
            >
              <span className="ni-icon" aria-hidden="true">{n.icon}</span>
              <span className="ni-text">
                <span className="ni-label">
                  {n.label}
                  {n.id === "list" && rangeData.data ? <span className="ni-count">{fmt(rangeData.data.visits.length)}</span> : null}
                </span>
                <span className="ni-sub">{n.sub}</span>
              </span>
            </button>
          ))}
        </div>
      </nav>

      <main>
        <div className="print-only">
          <h2 style={{ margin: "0 0 4px" }}>
            {tab === "shift" ? "สรุปส่งเวร ห้องฉุกเฉิน" : "รายงานห้องฉุกเฉิน"} — {info.hospitalName || info.hospitalCode}
          </h2>
          {tab !== "shift" && (
            <div className="muted small">ช่วงวันที่ {rangeText} · พิมพ์เมื่อ {new Date().toLocaleString("th-TH")}</div>
          )}
        </div>


        {isRangeTab && (
          <div className="toolbar glass no-print">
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
            <button
              className="btn sm"
              onClick={() => {
                void rangeData.reload();
                if (tab === "staff" || tab === "refer") void rangeEms.reload();
              }}
              disabled={rangeData.loading}
              title="โหลดข้อมูลใหม่"
            >⟳ รีเฟรช</button>
            <button className="btn sm" onClick={() => window.print()}>🖨 พิมพ์</button>
            <span className="range-label">{rangeText}</span>
          </div>
        )}

        {info.mode === "demo" && (
          <div className="banner warn no-print">โหมดสาธิต: ตัวเลขทั้งหมดเป็นข้อมูลจำลอง ไม่ใช่ข้อมูลผู้ป่วยจริง</div>
        )}
        {active.error && (
          <div className="banner err">
            {active.error} <button className="btn sm" onClick={() => active.reload()}>ลองใหม่</button>
          </div>
        )}
        {isRangeTab && rangeData.data?.truncated && (
          <div className="banner warn">ข้อมูลเกิน {fmt(MAX_ROWS)} รายการ แสดงเฉพาะ {fmt(MAX_ROWS)} รายการแรก — กรุณาเลือกช่วงวันที่ให้สั้นลง</div>
        )}
        {missing.length > 0 && tab !== "schema" && (
          <div className="banner info small no-print">
            บางข้อมูลไม่พบในฐานข้อมูลนี้และแสดงเป็น "ไม่ระบุ": {missing.join(", ")} (ดูรายละเอียดที่แท็บ "ตรวจสอบฐานข้อมูล")
          </div>
        )}

        {tab === "shift" ? (
          <ShiftView
            shift={shift}
            onShift={setShift}
            visits={shiftData.data?.visits ?? null}
            loading={shiftData.loading}
            loadedAt={shiftData.loadedAt}
            onReload={() => {
              void shiftData.reload();
              void shiftEms.reload();
            }}
            emsRuns={shiftEms.data?.columns ? shiftEms.data.runs : null}
            ds={ds}
            autoRefresh={followNow && shiftActive}
            userName={info.userName}
            timeColumns={shiftData.data?.timeColumns ?? null}
            onConfigureTime={info.mode === "demo" ? undefined : () => setTab("schema")}
            onNotify={() => setNotifyOpen(true)}
          />
        ) : tab === "notify" ? (
          <NotifySettings ds={ds} state={notify} />
        ) : tab === "schema" ? (
          <SchemaCheck
            ds={ds}
            lastSql={rangeData.data?.sql ?? ""}
            missing={missing}
            timeColumns={rangeData.data?.timeColumns ?? null}
            onTimeConfigChanged={() => {
              void rangeData.reload();
              void shiftData.reload();
            }}
          />
        ) : rangeData.loading && !rangeData.data ? (
          <div className="loading"><div className="spinner" />กำลังดึงข้อมูล… {rangeData.progress ? `${fmt(rangeData.progress)} รายการ` : ""}</div>
        ) : rangeData.data && summary ? (
          <div style={{ opacity: rangeData.loading ? 0.55 : 1, transition: "opacity .2s" }}>
            {tab === "staff" ? (
              <Staffing ds={ds} reloadKey={rangeData.loadedAt} visits={rangeData.data.visits} from={range.from} to={range.to} emsRuns={rangeEms.data?.columns ? rangeEms.data.runs : null} />
            ) : tab === "refer" ? (
              <ReferEms
                ds={ds}
                visits={rangeData.data.visits}
                from={range.from}
                to={range.to}
                ems={rangeEms.data}
                emsLoading={rangeEms.loading}
                emsError={rangeEms.error}
                onEmsConfigChanged={() => {
                  void rangeEms.reload();
                  void shiftEms.reload();
                }}
              />
            ) : tab === "overview" ? (
              <Overview
                s={summary}
                visits={rangeData.data.visits}
                timeColumns={rangeData.data.timeColumns}
                onConfigureTime={info.mode === "demo" ? undefined : () => setTab("schema")}
              />
            ) : (
              <PatientList visits={rangeData.data.visits} filename={`er-report_${range.from}_${range.to}.csv`} />
            )}
          </div>
        ) : null}

        <p className="footer-note">
          {active.loadedAt ? `ข้อมูล ณ ${active.loadedAt.toLocaleTimeString("th-TH")} น. · ` : ""}แหล่งข้อมูล: HOSxP (er_regist, ovst) · © 2569 โรงพยาบาลดอยสะเก็ด
        </p>
      </main>
      </div>
      {notifyOpen && (
        <NotifyDialog
          ds={ds}
          cfg={notify.cfg}
          shift={shift}
          onClose={() => setNotifyOpen(false)}
          onOpenSettings={() => {
            setNotifyOpen(false);
            setTab("notify");
          }}
        />
      )}
      <NotifyToast entry={autoEntry} onClose={closeToast} />
    </>
  );
}
