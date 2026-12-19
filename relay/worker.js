/**
 * ตัวกลางส่ง MOPH Notify สำหรับรายงานห้องฉุกเฉิน (Cloudflare Worker)
 *
 * หน้าเว็บส่ง POST { messages: [...] } พร้อม header x-relay-token มาที่นี่
 * ตัวกลางเติม client-key / secret-key (เก็บเป็น secret ของ Worker) แล้วส่งต่อไป MOPH Notify
 * คีย์ MOPH จึงไม่อยู่ในเบราว์เซอร์และไม่อยู่ในฐานข้อมูล HOSxP
 *
 * ตั้งค่า (wrangler):
 *   wrangler secret put MOPH_CLIENT_KEY
 *   wrangler secret put MOPH_SECRET_KEY
 *   wrangler secret put RELAY_TOKEN          (รหัสยาว ๆ ที่สุ่มขึ้นเอง แล้วนำไปกรอกในหน้า "แจ้งเตือน MOPH")
 *   ALLOWED_ORIGINS (vars)                  เช่น "https://xxxx.bmscloud.in.th,http://localhost:5173"
 *   MOPH_NOTIFY_URL (vars, ไม่บังคับ)        ค่าปกติ https://morpromt2f.moph.go.th/api/notify/send?messages=yes
 */

const DEFAULT_URL = "https://morpromt2f.moph.go.th/api/notify/send?messages=yes";
const MAX_BODY = 30_000;
const MAX_MESSAGES = 5;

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
    const reply = (status, body) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8" } });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return reply(405, { status: 405, message: "POST only" });
    if (!originOk) return reply(403, { status: 403, message: "origin not allowed" });
    if (!env.MOPH_CLIENT_KEY || !env.MOPH_SECRET_KEY || !env.RELAY_TOKEN) {
      return reply(500, { status: 500, message: "relay secrets not configured" });
    }
    if (request.headers.get("x-relay-token") !== env.RELAY_TOKEN) {
      return reply(401, { status: 401, message: "invalid relay token" });
    }

    const raw = await request.text();
    if (raw.length > MAX_BODY) return reply(413, { status: 413, message: "message too large" });
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply(400, { status: 400, message: "invalid JSON" });
    }
    const messages = body && Array.isArray(body.messages) ? body.messages : null;
    if (!messages || messages.length === 0 || messages.length > MAX_MESSAGES) {
      return reply(400, { status: 400, message: `messages must be an array of 1-${MAX_MESSAGES}` });
    }
    if (!messages.every((m) => m && (m.type === "text" || m.type === "flex"))) {
      return reply(400, { status: 400, message: "only text and flex messages are allowed" });
    }

    const res = await fetch(env.MOPH_NOTIFY_URL || DEFAULT_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "client-key": env.MOPH_CLIENT_KEY,
        "secret-key": env.MOPH_SECRET_KEY,
      },
      body: JSON.stringify({ messages }),
    });
    const text = await res.text();
    return new Response(text || JSON.stringify({ status: res.status }), {
      status: res.status,
      headers: { ...cors, "content-type": res.headers.get("content-type") || "application/json; charset=utf-8" },
    });
  },
};
