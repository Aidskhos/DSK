import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeNotifyCfg,
  dueShift,
  encodeNotifyCfg,
  flexMessage,
  HosxpNotifyStore,
  MOPH_NOTIFY_URL,
  sendNotify,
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
  });
});

describe("config encoding", () => {
  it("round-trips", () => {
    const c: NotifyConfig = { mode: "relay", url: "https://x.workers.dev", token: "t", format: "text", auto: true, delayMin: 20 };
    expect(decodeNotifyCfg(encodeNotifyCfg(c), c.url, c.token)).toEqual(c);
    expect(decodeNotifyCfg("")).toEqual(DEFAULT_NOTIFY);
  });
  it("stores in sys_var and verifies", async () => {
    const mem = new Map<string, string>();
    const store = new HosxpNotifyStore({ get: async (n) => mem.get(n) ?? "", set: async (n, v) => void mem.set(n, v) });
    const c: NotifyConfig = { ...DEFAULT_NOTIFY, mode: "relay", url: "https://r.example", token: "abc" };
    await store.save(c);
    expect(mem.get("ERRPT_NTF_CFG")).toBe("1|relay|flex|0|15");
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

describe("sendNotify", () => {
  afterEach(() => vi.unstubAllGlobals());
  const relay: NotifyConfig = { ...DEFAULT_NOTIFY, mode: "relay", url: "https://r.example/send", token: "tok" };

  it("posts to the relay with the token", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: 200, message: "succeed" })));
    vi.stubGlobal("fetch", f);
    const r = await sendNotify(relay, [{ type: "text", text: "x" }]);
    expect(r.ok).toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://r.example/send");
    expect((init.headers as Record<string, string>)["x-relay-token"]).toBe("tok");
    expect(JSON.parse(String(init.body))).toEqual({ messages: [{ type: "text", text: "x" }] });
  });

  it("direct mode sends MOPH keys", async () => {
    const f = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", f);
    await sendNotify({ ...DEFAULT_NOTIFY, mode: "direct" }, [], { clientKey: "c", secretKey: "s" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(MOPH_NOTIFY_URL);
    expect(init.headers).toMatchObject({ "client-key": "c", "secret-key": "s" });
  });

  it("reports API errors and network (CORS) failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ status: 401, message: "Unauthorized" }))));
    expect((await sendNotify(relay, [])).ok).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const r = await sendNotify({ ...DEFAULT_NOTIFY, mode: "direct" }, [], { clientKey: "c", secretKey: "s" });
    expect(r.ok).toBe(false);
    expect(r.detail).toContain("CORS");
  });

  it("refuses when not configured", async () => {
    expect((await sendNotify(DEFAULT_NOTIFY, [])).ok).toBe(false);
    expect((await sendNotify({ ...relay, url: "http://insecure" }, [])).detail).toContain("https");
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
  const env = { MOPH_CLIENT_KEY: "ck", MOPH_SECRET_KEY: "sk", RELAY_TOKEN: "rt", ALLOWED_ORIGINS: "https://app.example" };
  const req = (headers: Record<string, string>, body: unknown) =>
    new Request("https://relay.example/", { method: "POST", headers: { origin: "https://app.example", ...headers }, body: JSON.stringify(body) });

  it("forwards with MOPH keys", async () => {
    const f = vi.fn(async () => new Response('{"status":200}', { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    const res = await worker.fetch(req({ "x-relay-token": "rt" }, { messages: [{ type: "text", text: "hi" }] }), env);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://app.example");
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toMatchObject({ "client-key": "ck", "secret-key": "sk" });
  });

  it("rejects bad token, origin and message types", async () => {
    vi.stubGlobal("fetch", vi.fn());
    expect((await worker.fetch(req({ "x-relay-token": "no" }, { messages: [{ type: "text", text: "x" }] }), env)).status).toBe(401);
    expect((await worker.fetch(req({ "x-relay-token": "rt", origin: "https://evil.example" }, { messages: [] }), env)).status).toBe(403);
    expect((await worker.fetch(req({ "x-relay-token": "rt" }, { messages: [{ type: "image" }] }), env)).status).toBe(400);
    expect((await worker.fetch(req({ "x-relay-token": "rt" }, { messages: [{ type: "text", text: "x" }] }), { ...env, RELAY_TOKEN: "" })).status).toBe(500);
  });
});
