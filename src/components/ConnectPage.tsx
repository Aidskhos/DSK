import { useState } from "react";
import { cleanSessionId, isLikelySessionId } from "../lib/session";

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
      <form
        className="card box"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) props.onConnect(cleanSessionId(id));
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div className="logo" style={{ width: 40, height: 40, borderRadius: 10, background: "var(--brand)", color: "#fff", display: "grid", placeItems: "center", fontWeight: 800, fontSize: 24 }}>+</div>
          <div>
            <h2>รายงานห้องฉุกเฉิน (ER)</h2>
            <div className="muted small">เชื่อมต่อฐานข้อมูล HOSxP ผ่าน BMS Session</div>
          </div>
        </div>

        <label htmlFor="sid">รหัสเซสชัน BMS (BMS Session ID)</label>
        <input
          id="sid"
          value={id}
          onChange={(e) => setId(e.target.value)}
          placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
          autoFocus
          autoComplete="off"
          spellCheck={false}
        />
        {id && !valid && <div className="small bad" style={{ marginTop: 4 }}>รูปแบบรหัสไม่ถูกต้อง (ต้องเป็น GUID)</div>}
        {props.error && <div className="banner err" style={{ marginTop: 10 }}>{props.error}</div>}

        <div className="actions">
          <button className="btn primary" type="submit" disabled={!valid || props.busy}>
            {props.busy ? "กำลังเชื่อมต่อ…" : "เชื่อมต่อ →"}
          </button>
          <button className="btn" type="button" onClick={props.onDemo} disabled={props.busy}>ดูตัวอย่าง (ข้อมูลจำลอง)</button>
        </div>

        <ol>
          <li>เปิดจาก HOSxP: Application › Tools › BMS Cloud › BMS Marketplace / BMS Dashboard ระบบจะส่งรหัสเซสชันมาให้อัตโนมัติ</li>
          <li>ผู้ใช้ต้องเข้าระบบ HOSxP ด้วย ProviderID และมีสิทธิ์กลุ่ม BMS Cloud Service</li>
          <li>เซสชันมีอายุประมาณ 10 ชั่วโมง หากหมดอายุให้เปิดรายงานใหม่จาก HOSxP</li>
        </ol>
      </form>
    </div>
  );
}
