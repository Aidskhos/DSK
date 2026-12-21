/**
 * ตัวกลางส่ง MOPH Notify / MOPH Alert สำหรับรายงานห้องฉุกเฉิน (Cloudflare Worker)
 *
 *   POST <worker>/notify  → MOPH Notify  (กลุ่ม LINE)            body { messages }
 *   POST <worker>/alert   → MOPH Alert 3.1 (หมอพร้อม รายบุคคล)   body { messages, message_title, message_text, message_html, message_type }
 *   (POST <worker>/ เท่ากับ /notify — รองรับการตั้งค่าเดิม)
 *
 * หน้าเว็บส่ง header x-relay-token มาด้วย ตัวกลางเติม client-key / secret-key และ (สำหรับ Alert)
 * เลขบัตรประชาชนผู้รับจาก ALERT_CIDS — คีย์และเลขบัตรจึงไม่อยู่ในเบราว์เซอร์และไม่อยู่ในฐานข้อมูล HOSxP
 * และใช้ token นี้ส่งหาคนอื่นนอกรายชื่อไม่ได้
 *
 * secret (wrangler secret put …):
 *   RELAY_TOKEN                         รหัสยาว ๆ ที่สุ่มเอง (กรอกในหน้า "แจ้งเตือน MOPH")
 *   MOPH_CLIENT_KEY, MOPH_SECRET_KEY    คีย์ MOPH Notify (CMS MOPH Notify › เมนูหน่วยบริการ)
 *   ALERT_CLIENT_KEY, ALERT_SECRET_KEY  คีย์ MOPH Alert (CMS MOPH ALERTING)
 *   ALERT_CIDS                          เลขบัตรประชาชนผู้รับ Alert คั่นด้วย ,
 * vars (wrangler.toml):
 *   ALLOWED_ORIGINS                     โดเมนที่เปิดหน้ารายงาน คั่นด้วย ,
 *   MOPH_NOTIFY_URL, MOPH_ALERT_URL     (ไม่บังคับ) เปลี่ยนปลายทาง เช่น UAT
 */

const NOTIFY_URL = "https://morpromt2f.moph.go.th/api/notify/send";
const ALERT_URL = "https://morpromt2c.moph.go.th/alert/v3.1/messages";
const MAX_BODY = 60_000;
const MAX_MESSAGES = 5;

const validCid = (cid) => {
  if (!/^\d{13}$/.test(cid)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(cid[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(cid[12]);
};

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : undefined);

export default {
  async fetch(request, env) {
    const origin = request.headers.get("origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const originOk = allowed.length === 0 || allowed.includes("*") || allowed.includes(origin);
    const cors = {
      "access-control-allow-origin": originOk && origin ? origin : allowed[0] || "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, x-relay-token",
      "access-control-max-age": "86400",
      vary: "origin",
    };
    const reply = (code, message) =>
      new Response(JSON.stringify({ message, message_code: code }), {
        status: code,
        headers: { ...cors, "content-type": "application/json; charset=utf-8" },
      });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return reply(405, "POST only");
    if (!originOk) return reply(403, "origin not allowed");

    const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
    const channel = path === "/alert" ? "alert" : path === "/" || path === "/notify" ? "notify" : null;
    if (!channel) return reply(404, "use /notify or /alert");

    if (!env.RELAY_TOKEN) return reply(500, "relay secrets not configured");
    if (request.headers.get("x-relay-token") !== env.RELAY_TOKEN) return reply(401, "invalid relay token");

    const clientKey = channel === "alert" ? env.ALERT_CLIENT_KEY : env.MOPH_CLIENT_KEY;
    const secretKey = channel === "alert" ? env.ALERT_SECRET_KEY : env.MOPH_SECRET_KEY;
    if (!clientKey || !secretKey) return reply(500, `${channel} keys not configured`);

    const raw = await request.text();
    if (raw.length > MAX_BODY) return reply(413, "message too large");
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply(400, "invalid JSON");
    }
    const messages = body && Array.isArray(body.messages) ? body.messages : null;
    if (!messages || messages.length === 0 || messages.length > MAX_MESSAGES) {
      return reply(400, `messages must be an array of 1-${MAX_MESSAGES}`);
    }
    if (!messages.every((m) => m && (m.type === "text" || m.type === "flex"))) {
      return reply(400, "only text and flex messages are allowed");
    }

    let payload;
    if (channel === "alert") {
      // ผู้รับมาจาก ALERT_CIDS เท่านั้น — ไม่รับ cid จากหน้าเว็บ
      const cid = (env.ALERT_CIDS || "")
        .split(/[\s,;]+/)
        .map((c) => c.replace(/-/g, ""))
        .filter(validCid);
      if (cid.length === 0) return reply(500, "ALERT_CIDS not configured");
      payload = {
        cid,
        messages,
        message_title: str(body.message_title, 200),
        message_text: str(body.message_text, 200),
        message_html: str(body.message_html, 20_000),
        message_type: "HPT",
      };
    } else {
      payload = { messages };
    }

    const res = await fetch(channel === "alert" ? env.MOPH_ALERT_URL || ALERT_URL : env.MOPH_NOTIFY_URL || NOTIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "client-key": clientKey, "secret-key": secretKey },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    return new Response(text || JSON.stringify({ message_code: res.status }), {
      status: res.status,
      headers: { ...cors, "content-type": res.headers.get("content-type") || "application/json; charset=utf-8" },
    });
  },
};
