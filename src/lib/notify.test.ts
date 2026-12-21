import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeNotifyCfg,
  dueShift,
  encodeNotifyCfg,
  flexMessage,
  HosxpNotifyStore,
  MOPH_ALERT_URL,
  MOPH_NOTIFY_URL,
  alertExtras,
  buildOutgoing,
  readMophResponse,
  relayUrl,
  sendNotify,
  shiftFromSearch,
  shiftLink,
  EMPTY_KEYS,
  type DirectKeys,
  type Outgoing,
  shiftCode,
  textMessage,
  DEFAULT_NOTIFY,
  type NotifyConfig,
  type NotifyStore,
} from "./notify";
import { buildShiftReport } from "./shiftReport";
import { runAutoNotify } from "./autoNotify";
import { DEFAULT_PROD_SETTINGS } from "./productivity";
import type { ErVisit } from "./types";
import type { ErDataSource } from "./dataSource";
// @ts-expect-error plain JS worker
import worker from "../../relay/worker.js";

const visit = (p: Partial<ErVisit>): ErVisit =>
  ({
    vn: "1", hn: "000123", vstdate: "2026-12-18", vsttime: "09:00:00", fname: "สมชาย", lname: "ใจดี", sex: "1", age_y: 40,
    pttype: null, pttype_name: null, emergency_type: null, emergency_type_name: null, triage_level: "3", triage_name: null,
    er_pt_type_name: null, dch_type: "1", dch_type_name: null, pdx: null, pdx_name: null, an: null, refer_out: null,
    arrive_min: null, triage_min: null, doctor_min: null,
    ...p,
  }) as ErVisit;

const ref = { date: "2026-12-18", shift: "morning" as const };
const visits = [
  visit({ vn: "1", triage_level: "1", an: "690001", vsttime: "08:30:00" }),
  visit({ vn: "2", triage_level: "2", refer_out: 1, vsttime: "10:00:00" }),
  visit({ vn: "3", triage_level: "4", vsttime: "15:59:00" }),
  visit({ vn: "4", triage_level: null, vsttime: "12:00:00", dch_type: null }),
  visit({ vn: "5", triage_level: "5", vsttime: "16:10:00" }), // เวรบ่าย
];
const report = buildShiftReport({
  ref,
  visits,
  emsRuns: [{ date: "2026-12-18", minute: 9 * 60, type: "ALS", raw: {} }],
  settings: DEFAULT_PROD_SETTINGS,
  staffMap: { "2026-12-18|morning": { rn: 5, pn: 1, na: 2 } },
  hospitalName: "โรงพยาบาลทดสอบ",
  sender: "พยาบาล ก",
  now: new Date(2026, 11, 18, 16, 20),
});

describe("buildShiftReport", () => {
  it("counts only the chosen shift", () => {
    expect(report.patients).toBe(4);
    expect(report.byLevel).toMatchObject({ "1": 1, "2": 1, "4": 1, "5": 0, "?": 1 });
    expect(report.admit).toBe(1);
    expect(report.referOut).toBe(1);
    expect(report.ems).toBe(1);
    expect(report.pending).toBe(1);
    expect(report.partial).toBe(false);
    expect(report.staff).toMatchObject({ rn: 5, pn: 1, recorded: true });
  });
});

describe("messages", () => {
  it("text has the summary and no patient identifiers", () => {
    const t = textMessage(report);
    expect(t).toContain("สรุปเวรเช้า");
    expect(t).toContain("ผู้ป่วย 4 ราย");
    expect(t).toContain("RN 5 · PN 1 · NA 2");
    for (const s of ["สมชาย", "ใจดี", "000123", "690001"]) expect(t).not.toContain(s);
  });
  it("flex is a bubble with alt text and no identifiers", () => {
    const f = flexMessage(report);
    expect(f.type).toBe("flex");
    expect(String(f.altText)).toContain("ผู้ป่วย 4 ราย");
    const json = JSON.stringify(f);
    expect(json).not.toContain("สมชาย");
    expect(json).not.toContain("000123");
    expect(json).not.toMatch(/"text":""/);
    const header = (f.contents as { header: Record<string, unknown> }).header;
    expect(header.background).toMatchObject({ type: "linearGradient", startColor: "#7F1D3A", endColor: "#C2452D" });
    expect(json).toContain("https://erpdsk.ai-dskhos.workers.dev/Assets/dsk-logo-square.png");
    // adjustMode ใช้ได้เฉพาะข้อความที่ไม่ตัดบรรทัด (ข้อกำหนดของ LINE Flex)
    expect(json).not.toMatch(/"wrap":true[^{}]*"adjustMode"|"adjustMode"[^{}]*"wrap":true/);
  });
});


describe("message format choice", () => {
  it("flex = การ์ดอย่างเดียว, text = ข้อความอย่างเดียว, both = การ์ดแล้วตามด้วยข้อความ", () => {
    expect(buildOutgoing(report, "flex").messages.map((m) => m.type)).toEqual(["flex"]);
    expect(buildOutgoing(report, "text").messages.map((m) => m.type)).toEqual(["text"]);
    expect(buildOutgoing(report, "both").messages.map((m) => m.type)).toEqual(["flex", "text"]);
  });
  it("จำรูปแบบที่เลือกไว้ใน sys_var ได้ทั้ง 3 แบบ ค่าแปลกกลับเป็นการ์ด", () => {
    for (const f of ["flex", "text", "both"] as const) {
      expect(decodeNotifyCfg(encodeNotifyCfg({ ...DEFAULT_NOTIFY, mode: "relay", format: f })).format).toBe(f);
    }
    expect(decodeNotifyCfg("2|relay|xml|0|15|n").format).toBe("flex");
  });
});

describe("config encoding", () => {
  it("round-trips with channels", () => {
    const c: NotifyConfig = {
      mode: "relay", url: "https://x.workers.dev", token: "t", format: "text", auto: true, delayMin: 20,
      channels: { notify: true, alert: true }, link: "https://er.example/app",
    };
    expect(encodeNotifyCfg(c)).toBe("2|relay|text|1|20|na");
    expect(decodeNotifyCfg(encodeNotifyCfg(c), c.url, c.token, c.link)).toEqual(c);
    expect(decodeNotifyCfg(encodeNotifyCfg({ ...c, channels: { notify: false, alert: true } })).channels).toEqual({ notify: false, alert: true });
    expect(decodeNotifyCfg("")).toEqual(DEFAULT_NOTIFY);
  });
  it("reads the v1 format (before MOPH Alert) as Notify only", () => {
    expect(decodeNotifyCfg("1|relay|flex|1|15").channels).toEqual({ notify: true, alert: false });
  });
  it("stores in sys_var and verifies", async () => {
    const mem = new Map<string, string>();
    const store = new HosxpNotifyStore({ get: async (n) => mem.get(n) ?? "", set: async (n, v) => void mem.set(n, v) });
    const c: NotifyConfig = { ...DEFAULT_NOTIFY, mode: "relay", url: "https://r.example", token: "abc", link: "https://er.example/" };
    await store.save(c);
    expect(mem.get("ERRPT_NTF_LINK")).toBe("https://er.example/");
    expect(mem.get("ERRPT_NTF_CFG")).toBe("2|relay|flex|0|15|n");
    expect(await store.load()).toEqual(c);
  });
});

describe("dueShift", () => {
  it("returns the shift that just ended once the delay passed", () => {
    expect(dueShift(new Date(2026, 11, 19, 8, 10), 15)).toBeNull();
    expect(dueShift(new Date(2026, 11, 19, 8, 15), 15)).toEqual({ date: "2026-12-19", shift: "night" });
    expect(dueShift(new Date(2026, 11, 19, 0, 30), 15)).toEqual({ date: "2026-12-18", shift: "afternoon" });
    expect(shiftCode({ date: "2026-12-18", shift: "afternoon" }) < shiftCode({ date: "2026-12-19", shift: "night" })).toBe(true);
  });
});

describe("open-report button", () => {
  const ref = { date: "2026-12-18", shift: "morning" as const };
  it("adds the shift to the link and reads it back", () => {
    expect(shiftLink("https://er.example/app?x=1", ref)).toBe("https://er.example/app?x=1&shift=2026-12-18.morning");
    expect(shiftLink("", ref)).toBeNull();
    expect(shiftLink("http://er.example", ref)).toBeNull();
    expect(shiftLink("javascript:alert(1)", ref)).toBeNull();
    expect(shiftFromSearch("?bms-session-id=x&shift=2026-12-18.morning")).toEqual(ref);
    expect(shiftFromSearch("?shift=2026-12-18.evening")).toBeNull();
  });
  it("puts a uri button in the Flex footer, a link in text and Alert HTML", () => {
    const out = buildOutgoing(report, "flex", "https://er.example/");
    const footer = JSON.stringify((out.messages[0].contents as { footer: unknown }).footer);
    expect(footer).toContain('"type":"button"');
    expect(footer).toContain('"uri":"https://er.example/?shift=2026-12-18.morning"');
    expect(footer).toContain("เปิดหน้ารายงาน ER");
    expect(out.alert.message_html).toContain('<a href="https://er.example/?shift=2026-12-18.morning">');
    const text = buildOutgoing(report, "text", "https://er.example/").messages[0].text as string;
    expect(text).toContain("https://er.example/?shift=2026-12-18.morning");
    expect(JSON.stringify(buildOutgoing(report, "flex", "").messages)).not.toContain('"button"');
  });
});

describe("MOPH Alert content", () => {
  it("builds title/text/html per the 3.1 spec, escaped and without identifiers", () => {
    const a = alertExtras({ ...report, hospitalName: "รพ.<ทดสอบ>" });
    expect(a.message_type).toBe("HPT");
    expect(a.message_title).toContain("สรุปเวรเช้า");
    expect(a.message_text).toContain("ผู้ป่วย 4 ราย");
    expect(a.message_html).toContain("&lt;ทดสอบ&gt;");
    expect(a.message_html).not.toContain("<ทดสอบ>");
    for (const s of ["สมชาย", "000123", "690001"]) expect(a.message_html).not.toContain(s);
  });
});

describe("responses", () => {
  it("reads message_code as documented and status as seen live", async () => {
    expect((await readMophResponse(new Response('{"message":"Success","message_code":200}'))).ok).toBe(true);
    const bad = await readMophResponse(new Response('{"message_code":401,"message":"No Cid"}'));
    expect(bad.ok).toBe(false);
    expect(bad.detail).toContain("No Cid");
    expect((await readMophResponse(new Response('{"status":401,"message":"Unauthorized"}'))).ok).toBe(false);
    expect((await readMophResponse(new Response("oops", { status: 502 }))).ok).toBe(false);
  });
});

describe("sendNotify", () => {
  afterEach(() => vi.unstubAllGlobals());
  const out: Outgoing = buildOutgoing(report, "text");
  const relay: NotifyConfig = { ...DEFAULT_NOTIFY, mode: "relay", url: "https://r.example/", token: "tok", channels: { notify: true, alert: true } };
  const keys: DirectKeys = { clientKey: "nc", secretKey: "ns" };
  const success = () => vi.fn(async () => new Response('{"message":"Success","message_code":200}'));

  it("relay: one request per channel, alert without cid", async () => {
    const f = success();
    vi.stubGlobal("fetch", f);
    const r = await sendNotify(relay, out);
    expect(r.ok).toBe(true);
    const calls = f.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map((c) => c[0])).toEqual(["https://r.example/notify", "https://r.example/alert"]);
    expect((calls[0][1].headers as Record<string, string>)["x-relay-token"]).toBe("tok");
    expect(JSON.parse(String(calls[0][1].body))).toEqual({ messages: out.messages });
    const alertBody = JSON.parse(String(calls[1][1].body));
    expect(alertBody.cid).toBeUndefined();
    expect(alertBody).toMatchObject({ message_type: "HPT", message_title: out.alert.message_title });
    expect(relayUrl("https://r.example///", "alert")).toBe("https://r.example/alert");
  });

  it("direct: documented Notify URL with Notify keys", async () => {
    const f = success();
    vi.stubGlobal("fetch", f);
    const r = await sendNotify({ ...relay, mode: "direct", channels: { notify: true, alert: false } }, out, keys);
    expect(r.ok).toBe(true);
    const calls = f.mock.calls as unknown as [string, RequestInit][];
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(MOPH_NOTIFY_URL);
    expect(MOPH_NOTIFY_URL).toBe("https://morpromt2f.moph.go.th/api/notify/send");
    expect(calls[0][1].headers).toMatchObject({ "client-key": "nc", "secret-key": "ns" });
    expect(JSON.parse(String(calls[0][1].body))).toEqual({ messages: out.messages });
  });

  it("direct: MOPH Alert is refused (its CORS does not allow the key headers)", async () => {
    const f = success();
    vi.stubGlobal("fetch", f);
    const r = await sendNotify({ ...relay, mode: "direct" }, out, keys);
    expect(r.ok).toBe(false);
    expect(r.detail).toContain("ตัวกลาง");
    expect(f).not.toHaveBeenCalled();
    expect(MOPH_ALERT_URL).toBe("https://morpromt2c.moph.go.th/alert/v3.1/messages");
  });

  it("reports per-channel results", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        new Response(url.endsWith("/alert") ? '{"message_code":401,"message":"No Cid"}' : '{"message":"Success","message_code":200}'),
      ),
    );
    const r = await sendNotify(relay, out);
    expect(r.ok).toBe(false);
    expect(r.results.notify?.ok).toBe(true);
    expect(r.results.alert?.ok).toBe(false);
    expect(r.detail).toContain("MOPH Alert");
  });

  it("network (CORS) failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const r = await sendNotify({ ...DEFAULT_NOTIFY, mode: "direct" }, out, keys);
    expect(r.ok).toBe(false);
    expect(r.detail).toContain("CORS");
    expect(r.results.notify?.ok).toBe(false);
  });

  it("refuses when not configured", async () => {
    expect((await sendNotify(DEFAULT_NOTIFY, out)).ok).toBe(false);
    expect((await sendNotify({ ...relay, url: "http://insecure" }, out)).detail).toContain("https");
    expect((await sendNotify({ ...relay, channels: { notify: false, alert: false } }, out)).detail).toContain("ช่องทาง");
    const direct = { ...relay, mode: "direct" as const, channels: { notify: true, alert: false } };
    expect((await sendNotify(direct, out, { ...EMPTY_KEYS })).detail).toContain("MOPH Notify");
  });
});

describe("runAutoNotify", () => {
  afterEach(() => vi.unstubAllGlobals());
  const cfg: NotifyConfig = { ...DEFAULT_NOTIFY, mode: "relay", url: "https://r.example", token: "t", auto: true };
  const fakeDs = () =>
    ({
      info: { mode: "bms", hospitalName: "รพ.", hospitalCode: "1", userName: "u" },
      fetchVisits: async () => ({ visits }),
      fetchEms: async () => ({ runs: [], columns: null }),
      staffStore: { loadSettings: async () => DEFAULT_PROD_SETTINGS, loadStaff: async () => ({}) },
    }) as unknown as ErDataSource;
  const memStore = (init = ""): NotifyStore & { v: string } => {
    const s = {
      v: init,
      kind: "local" as const,
      where: "",
      load: async () => cfg,
      save: async () => undefined,
      getSent: async () => s.v,
      setSent: async (x: string) => void (s.v = x),
    };
    return s;
  };
  const now = new Date(2026, 11, 18, 16, 30);

  it("sends once per shift", async () => {
    const f = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", f);
    const store = memStore();
    const e = await runAutoNotify(fakeDs(), cfg, store, { now, settleMs: 0 });
    expect(e?.ok).toBe(true);
    expect(store.v).toMatch(/^202612182:\w+:ok:\d+$/);
    expect(await runAutoNotify(fakeDs(), cfg, store, { now, settleMs: 0 })).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("restores the marker on failure so it can retry, up to the limit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad", { status: 500 })));
    const store = memStore("202612181:zz");
    const attempts = new Map<string, number>();
    const e = await runAutoNotify(fakeDs(), cfg, store, { now, settleMs: 0, attempts, maxAttempts: 1 });
    expect(e?.ok).toBe(false);
    expect(store.v).toBe("202612181:zz");
    expect(await runAutoNotify(fakeDs(), cfg, store, { now, settleMs: 0, attempts, maxAttempts: 1 })).toBeNull();
  });

  it("waits for a fresh claim by another machine but takes over a stale one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    const nowMin = Math.floor(now.getTime() / 60000);
    expect(await runAutoNotify(fakeDs(), cfg, memStore(`202612182:aa:c:${nowMin - 3}`), { now, settleMs: 0 })).toBeNull();
    const stale = memStore(`202612182:aa:c:${nowMin - 30}`);
    expect((await runAutoNotify(fakeDs(), cfg, stale, { now, settleMs: 0 }))?.ok).toBe(true);
    expect(await runAutoNotify(fakeDs(), cfg, memStore("202612182:old"), { now, settleMs: 0 })).toBeNull();
  });

  it("does nothing in demo mode or when off", async () => {
    const ds = fakeDs();
    (ds.info as { mode: string }).mode = "demo";
    expect(await runAutoNotify(ds, cfg, memStore(), { now, settleMs: 0 })).toBeNull();
    expect(await runAutoNotify(fakeDs(), { ...cfg, auto: false }, memStore(), { now, settleMs: 0 })).toBeNull();
  });
});

describe("relay worker", () => {
  afterEach(() => vi.unstubAllGlobals());
  const env = {
    MOPH_CLIENT_KEY: "ck", MOPH_SECRET_KEY: "sk", ALERT_CLIENT_KEY: "ak", ALERT_SECRET_KEY: "as",
    ALERT_CIDS: "1101700230708, 3100600445678, 123", RELAY_TOKEN: "rt", ALLOWED_ORIGINS: "https://app.example",
  };
  const req = (path: string, headers: Record<string, string>, body: unknown) =>
    new Request("https://relay.example" + path, { method: "POST", headers: { origin: "https://app.example", ...headers }, body: JSON.stringify(body) });
  const msg = { messages: [{ type: "text", text: "hi" }] };

  it("forwards Notify (/ and /notify) with Notify keys", async () => {
    const f = vi.fn(async () => new Response('{"message":"Success","message_code":200}', { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    for (const path of ["/", "/notify"]) {
      const res = await worker.fetch(req(path, { "x-relay-token": "rt" }, msg), env);
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe("https://app.example");
    }
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://morpromt2f.moph.go.th/api/notify/send");
    expect(init.headers).toMatchObject({ "client-key": "ck", "secret-key": "sk" });
  });

  it("forwards Alert with Alert keys and only the configured cids", async () => {
    const f = vi.fn(async () => new Response('{"message":"Success","message_code":200}'));
    vi.stubGlobal("fetch", f);
    const res = await worker.fetch(
      req("/alert", { "x-relay-token": "rt" }, { ...msg, cid: ["9999999999999"], message_title: "t", message_text: "x", message_html: "<div>h</div>" }),
      env,
    );
    expect(res.status).toBe(200);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://morpromt2c.moph.go.th/alert/v3.1/messages");
    expect(init.headers).toMatchObject({ "client-key": "ak", "secret-key": "as" });
    const b = JSON.parse(String(init.body));
    expect(b.cid).toEqual(["1101700230708", "3100600445678"]);
    expect(b).toMatchObject({ message_title: "t", message_text: "x", message_html: "<div>h</div>", message_type: "HPT" });
  });

  it("rejects bad token, origin, path, message types and missing secrets", async () => {
    vi.stubGlobal("fetch", vi.fn());
    expect((await worker.fetch(req("/notify", { "x-relay-token": "no" }, msg), env)).status).toBe(401);
    expect((await worker.fetch(req("/notify", { "x-relay-token": "rt", origin: "https://evil.example" }, msg), env)).status).toBe(403);
    expect((await worker.fetch(req("/other", { "x-relay-token": "rt" }, msg), env)).status).toBe(404);
    expect((await worker.fetch(req("/notify", { "x-relay-token": "rt" }, { messages: [{ type: "image" }] }), env)).status).toBe(400);
    expect((await worker.fetch(req("/notify", { "x-relay-token": "rt" }, msg), { ...env, RELAY_TOKEN: "" })).status).toBe(500);
    expect((await worker.fetch(req("/alert", { "x-relay-token": "rt" }, msg), { ...env, ALERT_CIDS: "" })).status).toBe(500);
    expect((await worker.fetch(req("/alert", { "x-relay-token": "rt" }, msg), { ...env, ALERT_CLIENT_KEY: "" })).status).toBe(500);
  });
});
