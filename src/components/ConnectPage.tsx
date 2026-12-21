import { useState } from "react";
import { cleanSessionId, isLikelySessionId } from "../lib/session";

const FEATURES = [
  ["◎", "ภาพรวมผู้ป่วย ER"],
  ["▲", "ระดับคัดกรอง 1–5"],
  ["◷", "ช่วงเวลา / เวร"],
  ["✚", "10 อันดับโรค"],
  ["⇄", "Admit / ส่งต่อ"],
  ["⬇", "ส่งออก CSV"],
] as const;

export function BrandDeco() {
  return (
    <>
      <div className="deco dots" aria-hidden="true" />
      <div className="deco orb-a" aria-hidden="true" />
      <div className="deco orb-b" aria-hidden="true" />
      <div className="deco shine" aria-hidden="true" />
    </>
  );
}

export function ConnectPage(props: {
  initialId: string;
  busy: boolean;
  error: string;
  onConnect: (id: string) => void;
  onDemo: () => void;
}) {
  const [id, setId] = useState(props.initialId);
  const valid = isLikelySessionId(id);
  return (
    <div className="connect">
      <div className="shell">
        {/* ซ้าย — แผงแบรนด์ */}
        <div className="brand">
          <BrandDeco />
          <span className="version">v1.0.0</span>
          <div>
            <div className="head">
              <div className="logo-tile"><img src="./dsk-logo.png" alt="" /></div>
              <div>
                <b>รายงานห้องฉุกเฉิน (ER)</b>
                <span>เชื่อมต่อฐานข้อมูล HOSxP</span>
              </div>
            </div>
            <h2>
              ยินดีต้อนรับ<br className="md-only" /> <span className="hl">สู่ระบบรายงาน ER</span>
            </h2>
            <p className="lead md-only">สรุปข้อมูลผู้ป่วยห้องฉุกเฉินจาก HOSxP แบบเรียลไทม์ ผ่าน BMS Session</p>
          </div>
          <div className="md-only">
            <p className="badges-title">รายงานที่มีในระบบ</p>
            <div className="badges">
              {FEATURES.map(([icon, label]) => (
                <div key={label}><i aria-hidden="true">{icon}</i>{label}</div>
              ))}
            </div>
          </div>
        </div>

        {/* ขวา — ฟอร์ม */}
        <div className="form">
          <form
            className="inner"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) props.onConnect(cleanSessionId(id));
            }}
          >
            <div className="eyebrow"><div className="bar" /><span>Connect</span></div>
            <h1>เชื่อมต่อ HOSxP</h1>
            <p className="hint">กรอกรหัสเซสชัน BMS เพื่อเข้าใช้งานรายงาน</p>

            <label htmlFor="sid">รหัสเซสชัน BMS (BMS Session ID) <span className="req">*</span></label>
            <div className="input-wrap">
              <span className="ico" aria-hidden="true">🔑</span>
              <input
                id="sid"
                className="input"
                value={id}
                onChange={(e) => setId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                autoFocus
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            {id && !valid && <div className="small bad" style={{ marginTop: 6 }}>รูปแบบรหัสไม่ถูกต้อง (ต้องเป็น GUID)</div>}
            {props.error && <div className="banner err" style={{ marginTop: 12, marginBottom: 0 }}>{props.error}</div>}

            <button className="btn primary block" type="submit" disabled={!valid || props.busy} style={{ marginTop: 18 }}>
              {props.busy ? "กำลังเชื่อมต่อ…" : "เชื่อมต่อ"} <span aria-hidden="true">→</span>
            </button>

            <div className="divider"><span>หรือ</span></div>

            <button className="btn outline block" type="button" onClick={props.onDemo} disabled={props.busy}>
              ดูตัวอย่าง (ข้อมูลจำลอง)
            </button>

            <ol>
              <li>เปิดจาก HOSxP: Application › Tools › BMS Cloud › BMS Marketplace หรือ BMS Dashboard ระบบจะส่งรหัสเซสชันมาให้อัตโนมัติ</li>
              <li>ต้องเข้าระบบ HOSxP ด้วย Provider ID และมีสิทธิ์กลุ่ม BMS Cloud Service</li>
              <li>เซสชันมีอายุประมาณ 10 ชั่วโมง</li>
            </ol>
            <p className="foot">© 2569 โรงพยาบาลดอยสะเก็ด · ระบบรายงานห้องฉุกเฉิน v1.0</p>
          </form>
        </div>
      </div>
    </div>
  );
}
