import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ErDataSource } from "../lib/dataSource";
import { explainError } from "../lib/dataSource";
import {
  activeChannels,
  addNotifyLog,
  alertExtras,
  buildOutgoing,
  CHANNEL_LABEL,
  DEFAULT_NOTIFY,
  dueShift,
  getDirectKeys,
  getNotifyLog,
  isAutoHost,
  maskCid,
  notifyReady,
  parseCids,
  reportHeadline,
  reportLines,
  sendNotify,
  setAutoHost,
  setDirectKeys,
  testOutgoing,
  textMessage,
  type Channel,
  type DirectKeys,
  type NotifyConfig,
  type NotifyFormat,
  type NotifyLogEntry,
  type NotifyMode,
  type SendAllResult,
} from "../lib/notify";
import { runAutoNotify } from "../lib/autoNotify";
import { collectShiftReport, type ShiftReport } from "../lib/shiftReport";
import { currentShift, SHIFT_INFO, stepShift, type ShiftRef } from "../lib/shift";
import { thaiDate } from "../lib/report";

/* ---------------- config hook ---------------- */

export interface NotifyState {
  cfg: NotifyConfig;
  loading: boolean;
  error: string | null;
  save(c: NotifyConfig): Promise<void>;
  reload(): void;
}

export function useNotifyConfig(ds: ErDataSource): NotifyState {
  const [cfg, setCfg] = useState<NotifyConfig>(DEFAULT_NOTIFY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    ds.notifyStore
      .load()
      .then((c) => alive && (setCfg(c), setError(null)))
      .catch((e) => alive && setError(`อ่านค่าตั้งการแจ้งเตือนไม่ได้: ${explainError(e)}`))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [ds, tick]);
  const save = useCallback(
    async (c: NotifyConfig) => {
      await ds.notifyStore.save(c);
      setCfg(c);
    },
    [ds],
  );
  return { cfg, loading, error, save, reload: () => setTick((t) => t + 1) };
}

/* ---------------- auto send ---------------- */

/** เครื่องที่เลือกให้ส่งอัตโนมัติ: ตรวจทุก 1 นาที */
export function useAutoNotify(ds: ErDataSource, cfg: NotifyConfig, onSent: (e: NotifyLogEntry) => void) {
  const attempts = useRef(new Map<string, number>());
  const busy = useRef(false);
  const cb = useRef(onSent);
  cb.current = onSent;
  useEffect(() => {
    if (!cfg.auto || cfg.mode === "off" || ds.info.mode === "demo" || !isAutoHost()) return;
    const run = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const e = await runAutoNotify(ds, cfg, ds.notifyStore, { attempts: attempts.current });
        if (e) cb.current(e);
      } catch {
        /* ลองใหม่รอบถัดไป */
      } finally {
        busy.current = false;
      }
    };
    void run();
    const id = window.setInterval(run, 60_000);
    return () => window.clearInterval(id);
  }, [ds, cfg]);
}

/* ---------------- preview ---------------- */

const LV_CLASS: Record<string, string> = { "1": "l1", "2": "l2", "3": "l3", "4": "l4", "5": "l5", "?": "lu" };

export function NotifyPreview({ report, format }: { report: ShiftReport; format: NotifyFormat }) {
  if (format === "text") {
    return (
      <div className="lf-chat">
        <div className="lf-bubble-text">{textMessage(report)}</div>
      </div>
    );
  }
  const lines = reportLines(report);
  return (
    <div className="lf-chat">
      <div className="lf-card">
        <div className="lf-head">
          <div className="lf-title">📋 {reportHeadline(report)}</div>
          <div className="lf-sub">{SHIFT_INFO[report.ref.shift].time} น. · {report.hospitalName}</div>
          {report.partial && (
            <div className="lf-partial">
              ข้อมูลระหว่างเวร ณ {report.generatedAt.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })} น.
            </div>
          )}
        </div>
        <div className="lf-body">
          <div className="lf-big">
            <span>ผู้ป่วยในเวร</span>
            <b>{report.patients}</b>
            <span>ราย</span>
          </div>
          <div className="lf-levels">
            {["1", "2", "3", "4", "5", "?"]
              .filter((k) => k !== "?" || report.byLevel["?"] > 0)
              .map((k) => (
                <div key={k} className={`lf-lv ${LV_CLASS[k]}`}>
                  <b>{report.byLevel[k]}</b>
                  <span>{k === "?" ? "ไม่ระบุ" : `ระดับ ${k}`}</span>
                </div>
              ))}
          </div>
          <hr />
          {lines.map((l) => (
            <div key={l.label} className="lf-row">
              <span>{l.icon} {l.label}</span>
              <b className={l.warn ? "warn" : ""}>{l.value}</b>
            </div>
          ))}
        </div>
        <div className="lf-foot">
          ส่งโดย {report.sender} · {report.generatedAt.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })} น. · รายงาน ER
        </div>
      </div>
    </div>
  );
}

/** ตัวอย่างกล่องข้อความในแอปหมอพร้อม (MOPH Alert: message_title / message_text / message_html) */
export function AlertInboxPreview({ report }: { report: ShiftReport }) {
  const a = alertExtras(report);
  return (
    <div className="mp-inbox">
      <div className="mp-bar">กล่องข้อความ · หมอพร้อม</div>
      <div className="mp-item">
        <span className="mp-ic" aria-hidden="true">📢</span>
        <span>
          <b>{a.message_title}</b>
          <span className="muted small">{a.message_text}</span>
        </span>
      </div>
      {/* message_html สร้างจากตัวเลขรวมของเวรและผ่านการ escape แล้ว */}
      <div className="mp-html" dangerouslySetInnerHTML={{ __html: a.message_html }} />
    </div>
  );
}

/** ช่องทางที่จะส่ง (แสดงในหน้าต่างส่ง) */
function channelSummary(cfg: NotifyConfig): string {
  const keys = getDirectKeys();
  return activeChannels(cfg)
    .map((ch) =>
      ch === "notify"
        ? `${CHANNEL_LABEL.notify} (กลุ่ม LINE)`
        : `${CHANNEL_LABEL.alert} (หมอพร้อม${cfg.mode === "direct" ? ` ${keys.alertCids.length} คน` : " · ผู้รับตามที่ตั้งในตัวกลาง"})`,
    )
    .join(" และ ");
}

function ResultBanner({ res }: { res: SendAllResult }) {
  const entries = Object.entries(res.results) as [Channel, { ok: boolean; detail: string }][];
  if (entries.length === 0) return <div className={`banner ${res.ok ? "ok" : "err"} small`}>{res.detail}</div>;
  return (
    <div className={`banner ${res.ok ? "ok" : "err"} small`}>
      {entries.map(([ch, r]) => (
        <div key={ch}>
          {r.ok ? "✔" : "✖"} <b>{CHANNEL_LABEL[ch]}</b>: {r.detail}
        </div>
      ))}
    </div>
  );
}

/* ---------------- send dialog (from the shift view) ---------------- */

export function NotifyDialog(props: {
  ds: ErDataSource;
  cfg: NotifyConfig;
  shift: ShiftRef;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const { ds, cfg, shift } = props;
  const [report, setReport] = useState<ShiftReport | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [format, setFormat] = useState<NotifyFormat>(cfg.format);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<SendAllResult | null>(null);
  const [view, setView] = useState<"line" | "inbox">("line");
  const demo = ds.info.mode === "demo";
  const notReady = notifyReady(cfg);

  useEffect(() => {
    let alive = true;
    collectShiftReport(ds, shift)
      .then((r) => alive && setReport(r))
      .catch((e) => alive && setLoadErr(explainError(e)));
    return () => {
      alive = false;
    };
  }, [ds, shift]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);

  const send = async () => {
    if (!report) return;
    setSending(true);
    setResult(null);
    const res = await sendNotify(cfg, buildOutgoing(report, format));
    addNotifyLog({ at: new Date().toISOString(), shift: reportHeadline(report), ok: res.ok, auto: false, detail: res.detail });
    setResult(res);
    setSending(false);
  };

  return (
    <div className="modal-back no-print" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal glass" role="dialog" aria-modal="true" aria-labelledby="ntf-title">
        <div className="modal-head">
          <h3 id="ntf-title">📣 แจ้งสรุปเวร (MOPH Notify / Alert)</h3>
          <button className="btn sm" onClick={props.onClose} aria-label="ปิด">✕</button>
        </div>
        <div className="modal-body">
          {!notReady && <p className="small ntf-to">ส่งไป: <b>{channelSummary(cfg)}</b></p>}
          <div className="ntf-format" role="group" aria-label="รูปแบบข้อความ">
            <button className="seg" aria-pressed={view === "line" && format === "flex"} onClick={() => (setView("line"), setFormat("flex"))}>การ์ดสี (Flex)</button>
            <button className="seg" aria-pressed={view === "line" && format === "text"} onClick={() => (setView("line"), setFormat("text"))}>ข้อความธรรมดา</button>
            {cfg.channels.alert && (
              <button className="seg" aria-pressed={view === "inbox"} onClick={() => setView("inbox")}>กล่องข้อความหมอพร้อม</button>
            )}
          </div>
          {loadErr && <div className="banner err">โหลดข้อมูลเวรไม่ได้: {loadErr}</div>}
          {!report && !loadErr && <div className="muted">กำลังดึงข้อมูลล่าสุดของเวร…</div>}
          {report && (view === "inbox" ? <AlertInboxPreview report={report} /> : <NotifyPreview report={report} format={format} />)}
          <p className="muted small">ข้อความมีเฉพาะตัวเลขรวมของเวร ไม่มีชื่อ, HN หรือข้อมูลระบุตัวผู้ป่วย</p>
          {demo && <div className="banner warn small">โหมดสาธิต: แสดงตัวอย่างข้อความเท่านั้น ไม่ส่งจริง (ข้อมูลจำลอง)</div>}
          {!demo && notReady && (
            <div className="banner info small">
              {notReady} —{" "}
              <button className="linklike" onClick={props.onOpenSettings}>ไปตั้งค่าการแจ้งเตือน</button>
            </div>
          )}
          {result && <ResultBanner res={result} />}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={props.onClose}>ปิด</button>
          <button className="btn primary" onClick={send} disabled={demo || !!notReady || !report || sending}>
            {sending ? "กำลังส่ง…" : "ส่งแจ้งเตือน"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- settings page ---------------- */

const MODE_LABEL: Record<NotifyMode, { t: string; d: string }> = {
  off: { t: "ปิด", d: "ไม่ส่งแจ้งเตือน" },
  relay: { t: "ส่งผ่านตัวกลาง (แนะนำ)", d: "คีย์และเลขบัตรผู้รับเก็บที่ตัวกลาง (Cloudflare Worker ใน relay/) — ปลอดภัยที่สุด ใช้ได้ทุกเครื่อง" },
  direct: { t: "ส่งตรงจากเบราว์เซอร์", d: "ไม่ต้องมีตัวกลาง — คีย์และเลขบัตรผู้รับเก็บในเบราว์เซอร์เครื่องนี้ ต้องกรอกทุกเครื่องที่ใช้ส่ง" },
};

export function NotifySettings({ ds, state }: { ds: ErDataSource; state: NotifyState }) {
  const [draft, setDraft] = useState<NotifyConfig>(state.cfg);
  const [keys, setKeys] = useState<DirectKeys>(() => getDirectKeys());
  const [autoHost, setAutoHostState] = useState(() => isAutoHost());
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<SendAllResult | null>(null);
  const [log, setLog] = useState<NotifyLogEntry[]>(() => getNotifyLog());
  const [showSecret, setShowSecret] = useState(false);
  const [cidText, setCidText] = useState(() => getDirectKeys().alertCids.join("\n"));
  const cids = useMemo(() => parseCids(cidText), [cidText]);
  const demo = ds.info.mode === "demo";

  useEffect(() => setDraft(state.cfg), [state.cfg]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(state.cfg);
  const lastDone = useMemo(() => stepShift(currentShift(), -1), []);
  const [previewRef, setPreviewRef] = useState<ShiftRef>(lastDone);
  const [preview, setPreview] = useState<ShiftReport | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setPreview(null);
    setPreviewErr(null);
    collectShiftReport(ds, previewRef)
      .then((r) => alive && setPreview(r))
      .catch((e) => alive && setPreviewErr(explainError(e)));
    return () => {
      alive = false;
    };
  }, [ds, previewRef]);

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      await state.save(draft);
      if (draft.mode === "direct") setDirectKeys(effKeys);
      setMsg({ ok: true, detail: `บันทึกแล้ว — ${ds.notifyStore.where}`, results: {} });
    } catch (e) {
      setMsg({ ok: false, detail: `บันทึกไม่สำเร็จ: ${explainError(e)} — ผู้ใช้ต้องมีสิทธิ์ตั้งค่าตัวแปรระบบ HOSxP`, results: {} });
    } finally {
      setSaving(false);
    }
  };

  const record = (e: NotifyLogEntry) => {
    addNotifyLog(e);
    setLog(getNotifyLog());
  };

  const test = async () => {
    setMsg(null);
    const res = await sendNotify(draft, testOutgoing(ds.info.hospitalName || ds.info.hospitalCode), effKeys);
    record({ at: new Date().toISOString(), shift: "ทดสอบ", ok: res.ok, auto: false, detail: res.detail });
    setMsg(res);
  };

  const sendPreview = async () => {
    if (!preview) return;
    setMsg(null);
    const res = await sendNotify(draft, buildOutgoing(preview, draft.format), effKeys);
    record({ at: new Date().toISOString(), shift: reportHeadline(preview), ok: res.ok, auto: false, detail: res.detail });
    setMsg(res);
  };

  const effKeys: DirectKeys = { ...keys, alertCids: cids.valid };
  const savedKeys = getDirectKeys();
  const keysDirty = draft.mode === "direct" && JSON.stringify(effKeys) !== JSON.stringify(savedKeys);
  const notReady = notifyReady(draft, effKeys);
  const setCh = (ch: Channel, on: boolean) => setDraft({ ...draft, channels: { ...draft.channels, [ch]: on } });
  const nextDue = dueShift(new Date(), draft.delayMin);

  return (
    <div className="notify-page">
      <section className="card">
        <div className="card-head">
          <h3>แจ้งสรุปรายเวรผ่าน MOPH Notify / MOPH Alert</h3>
          <span className="sub right">{ds.notifyStore.where}</span>
        </div>
        <p className="muted small" style={{ marginTop: 0 }}>
          ส่งสรุปเวร (จำนวนผู้ป่วยแยกระดับ, Admit, ส่งต่อ, EMS, ระยะเวลารอ, อัตรากำลัง/Productivity) — มีเฉพาะตัวเลขรวม ไม่มีข้อมูลผู้ป่วย
        </p>
        {state.error && <div className="banner err small">{state.error}</div>}

        <fieldset className="ntf-modes ntf-channels">
          <legend>ช่องทาง</legend>
          <label className={`ntf-mode ${draft.channels.notify ? "on" : ""}`}>
            <input type="checkbox" checked={draft.channels.notify} onChange={(e) => setCh("notify", e.target.checked)} />
            <span>
              <b>MOPH Notify — กลุ่ม LINE</b>
              <span className="muted small">ส่งเข้ากลุ่ม LINE ของหน่วยงาน · คีย์จาก CMS MOPH Notify › เมนูหน่วยบริการ</span>
            </span>
          </label>
          <label className={`ntf-mode ${draft.channels.alert ? "on" : ""}`}>
            <input type="checkbox" checked={draft.channels.alert} onChange={(e) => setCh("alert", e.target.checked)} />
            <span>
              <b>MOPH Alert — รายบุคคลในหมอพร้อม</b>
              <span className="muted small">ส่งถึงผู้บริหาร/หัวหน้าเวรใน LINE OA หมอพร้อมตามเลขบัตรประชาชน และเข้ากล่องข้อความแอปหมอพร้อม · คีย์จาก CMS MOPH ALERTING</span>
            </span>
          </label>
        </fieldset>

        <fieldset className="ntf-modes">
          <legend>วิธีส่ง</legend>
          {(Object.keys(MODE_LABEL) as NotifyMode[]).map((m) => (
            <label key={m} className={`ntf-mode ${draft.mode === m ? "on" : ""}`}>
              <input type="radio" name="ntf-mode" checked={draft.mode === m} onChange={() => setDraft({ ...draft, mode: m })} />
              <span>
                <b>{MODE_LABEL[m].t}</b>
                <span className="muted small">{MODE_LABEL[m].d}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {draft.mode === "relay" && (
          <div className="ntf-fields">
            <label>
              <span>URL ของตัวกลาง</span>
              <input
                className="field"
                type="url"
                placeholder="https://er-notify.<บัญชี>.workers.dev"
                value={draft.url}
                onChange={(e) => setDraft({ ...draft, url: e.target.value })}
              />
            </label>
            <label>
              <span>รหัสตัวกลาง (RELAY_TOKEN)</span>
              <input
                className="field"
                type={showSecret ? "text" : "password"}
                autoComplete="off"
                value={draft.token}
                onChange={(e) => setDraft({ ...draft, token: e.target.value })}
              />
            </label>
            <p className="muted small">
              URL และรหัสตัวกลางเก็บใน sys_var ให้ทุกเครื่องใช้ร่วมกัน — รหัสนี้ใช้ได้แค่ส่งข้อความผ่านตัวกลาง ไม่ใช่คีย์ MOPH
              {draft.channels.alert && (
                <> · MOPH Alert: ตั้ง <code>ALERT_CLIENT_KEY</code>, <code>ALERT_SECRET_KEY</code> และเลขบัตรผู้รับ <code>ALERT_CIDS</code> ที่ตัวกลาง (หน้าเว็บส่งหาคนนอกรายชื่อไม่ได้)</>
              )}
            </p>
          </div>
        )}
        {draft.mode === "direct" && draft.channels.notify && (
          <div className="ntf-fields">
            <h4>MOPH Notify (กลุ่ม LINE)</h4>
            <label>
              <span>client-key</span>
              <input className="field" type={showSecret ? "text" : "password"} autoComplete="off" value={keys.clientKey} onChange={(e) => setKeys({ ...keys, clientKey: e.target.value })} />
            </label>
            <label>
              <span>secret-key</span>
              <input className="field" type={showSecret ? "text" : "password"} autoComplete="off" value={keys.secretKey} onChange={(e) => setKeys({ ...keys, secretKey: e.target.value })} />
            </label>
          </div>
        )}
        {draft.mode === "direct" && draft.channels.alert && (
          <div className="ntf-fields">
            <h4>MOPH Alert (หมอพร้อม รายบุคคล)</h4>
            <label>
              <span>client-key</span>
              <input className="field" type={showSecret ? "text" : "password"} autoComplete="off" value={keys.alertClientKey} onChange={(e) => setKeys({ ...keys, alertClientKey: e.target.value })} />
            </label>
            <label>
              <span>secret-key</span>
              <input className="field" type={showSecret ? "text" : "password"} autoComplete="off" value={keys.alertSecretKey} onChange={(e) => setKeys({ ...keys, alertSecretKey: e.target.value })} />
            </label>
            <label className="wide">
              <span>เลขบัตรประชาชนผู้รับ (บรรทัดละ 1 คน)</span>
              <textarea
                className="field cid-input"
                rows={3}
                autoComplete="off"
                spellCheck={false}
                style={showSecret ? undefined : ({ WebkitTextSecurity: "disc" } as React.CSSProperties)}
                value={cidText}
                onChange={(e) => setCidText(e.target.value)}
              />
            </label>
            <p className="muted small">
              ถูกต้อง {cids.valid.length} คน{cids.valid.length > 0 ? `: ${cids.valid.map(maskCid).join(", ")}` : ""}
              {cids.invalid.length > 0 && <span className="err-text"> · เลขไม่ถูกต้อง {cids.invalid.length} รายการ (ตรวจหลักสุดท้าย)</span>}
              {" "}· ผู้รับต้องเป็นผู้ใช้ LINE OA หมอพร้อม
            </p>
          </div>
        )}
        {draft.mode === "direct" && (
          <p className="muted small">คีย์และเลขบัตรผู้รับเก็บในเบราว์เซอร์เครื่องนี้เท่านั้น ไม่บันทึกลงฐานข้อมูล — เครื่องอื่นต้องกรอกเอง</p>
        )}
        {draft.mode !== "off" && (
          <label className="chk small">
            <input type="checkbox" checked={showSecret} onChange={(e) => setShowSecret(e.target.checked)} /> แสดงรหัส
          </label>
        )}

        {draft.mode !== "off" && (
          <div className="ntf-grid">
            <fieldset>
              <legend>รูปแบบข้อความ</legend>
              <label className="chk">
                <input type="radio" name="ntf-fmt" checked={draft.format === "flex"} onChange={() => setDraft({ ...draft, format: "flex" })} />
                การ์ดสี (Flex Message)
              </label>
              <label className="chk">
                <input type="radio" name="ntf-fmt" checked={draft.format === "text"} onChange={() => setDraft({ ...draft, format: "text" })} />
                ข้อความธรรมดา
              </label>
            </fieldset>
            <fieldset>
              <legend>ส่งอัตโนมัติเมื่อจบเวร</legend>
              <label className="chk">
                <input type="checkbox" checked={draft.auto} onChange={(e) => setDraft({ ...draft, auto: e.target.checked })} />
                ส่งสรุปเวรอัตโนมัติ
              </label>
              <label className="chk">
                ส่งหลังจบเวร
                <input
                  className="field num"
                  type="number"
                  min={0}
                  max={240}
                  value={draft.delayMin}
                  onChange={(e) => setDraft({ ...draft, delayMin: Math.max(0, Math.min(240, Math.round(Number(e.target.value) || 0))) })}
                />
                นาที (รอบันทึกข้อมูลให้ครบ)
              </label>
              <label className="chk">
                <input
                  type="checkbox"
                  checked={autoHost}
                  onChange={(e) => {
                    setAutoHost(e.target.checked);
                    setAutoHostState(e.target.checked);
                  }}
                />
                ใช้เครื่องนี้เป็นเครื่องส่งอัตโนมัติ
              </label>
              <p className="muted small">
                เลือก 1–2 เครื่องที่เปิดหน้ารายงานค้างไว้ (เช่น เครื่องจุดคัดกรอง) — ระบบกันส่งซ้ำเมื่อเปิดหลายเครื่อง
                {draft.auto && autoHost && nextDue ? ` · ถึงเวลาส่ง ${SHIFT_INFO[nextDue.shift].name} แล้ว` : ""}
              </p>
            </fieldset>
          </div>
        )}

        {msg && <ResultBanner res={msg} />}
        {demo && <div className="banner warn small">โหมดสาธิต: บันทึกค่าในเครื่องนี้ และไม่ส่งข้อความจริง</div>}
        <div className="ntf-actions">
          <button className="btn primary" onClick={save} disabled={saving || (!dirty && !keysDirty)}>{saving ? "กำลังบันทึก…" : "บันทึกค่าตั้ง"}</button>
          <button className="btn" onClick={test} disabled={demo || !!notReady}>ส่งข้อความทดสอบ</button>
          {notReady && draft.mode !== "off" && <span className="muted small">{notReady}</span>}
          {(dirty || keysDirty) && <span className="muted small">มีการแก้ไขที่ยังไม่บันทึก</span>}
        </div>
      </section>

      <div className="ntf-two">
        <section className="card">
          <div className="card-head">
            <h3>ตัวอย่างข้อความ</h3>
            <div className="ntf-shiftpick">
              <button className="btn sm" onClick={() => setPreviewRef(stepShift(previewRef, -1))} aria-label="เวรก่อนหน้า">‹</button>
              <span>{SHIFT_INFO[previewRef.shift].name} {thaiDate(previewRef.date)}</span>
              <button className="btn sm" onClick={() => setPreviewRef(stepShift(previewRef, 1))} aria-label="เวรถัดไป">›</button>
            </div>
          </div>
          {previewErr && <div className="banner err small">{previewErr}</div>}
          {!preview && !previewErr && <div className="muted">กำลังโหลด…</div>}
          {preview && <NotifyPreview report={preview} format={draft.format} />}
          {preview && draft.channels.alert && (
            <>
              <h4 className="ntf-sub">กล่องข้อความหมอพร้อม (MOPH Alert)</h4>
              <AlertInboxPreview report={preview} />
            </>
          )}
          <div className="ntf-actions">
            <button className="btn" onClick={sendPreview} disabled={demo || !!notReady || !preview}>ส่งสรุปเวรนี้</button>
            <span className="muted small">ไม่มีชื่อ, HN หรือข้อมูลระบุตัวผู้ป่วย</span>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h3>ประวัติการส่ง (เครื่องนี้)</h3>
          </div>
          {log.length === 0 ? (
            <p className="muted small">ยังไม่มีการส่ง</p>
          ) : (
            <ul className="ntf-log">
              {log.map((e, i) => (
                <li key={i} className={e.ok ? "ok" : "fail"}>
                  <span className="ic">{e.ok ? "✔" : "✖"}</span>
                  <span>
                    <b>{e.shift}</b> {e.auto && <span className="tag">อัตโนมัติ</span>}
                    <span className="muted small"> · {new Date(e.at).toLocaleString("th-TH")}</span>
                    <span className="small d">{e.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/** ข้อความแจ้งผลการส่งอัตโนมัติ (มุมจอ) */
export function NotifyToast({ entry, onClose }: { entry: NotifyLogEntry | null; onClose: () => void }) {
  useEffect(() => {
    if (!entry) return;
    const id = window.setTimeout(onClose, 12_000);
    return () => window.clearTimeout(id);
  }, [entry, onClose]);
  if (!entry) return null;
  return (
    <div className={`toast no-print ${entry.ok ? "ok" : "err"}`} role="status">
      <b>📣 ส่งสรุปอัตโนมัติ: {entry.shift}</b>
      <span>{entry.detail}</span>
      <button className="btn sm" onClick={onClose} aria-label="ปิด">✕</button>
    </div>
  );
}
