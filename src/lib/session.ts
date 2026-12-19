/**
 * การรับ BMS Session ID
 * HOSxP ส่งมาทาง URL (?bms-session-id=...) เมื่อเปิดจาก BMS Marketplace / Dashboard / Welcome Screen
 * หากเปิดลิงก์เองจะให้ผู้ใช้กรอกรหัสเซสชันในหน้าเชื่อมต่อ
 */
const URL_KEYS = ["bms-session-id", "bms_session_id", "session_id", "sessionid", "session"];
const STORAGE_KEY = "bms-session-id";

const GUID_RE = /^\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?$/i;

export function isLikelySessionId(s: string): boolean {
  return GUID_RE.test(s.trim());
}

export function cleanSessionId(s: string): string {
  return s.trim().replace(/^\{|\}$/g, "");
}

export function sessionIdFromUrl(search: string): string | null {
  const p = new URLSearchParams(search);
  for (const k of URL_KEYS) {
    const v = p.get(k);
    if (v && v.trim()) return cleanSessionId(v);
  }
  return null;
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  try {
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : null;
  } catch {
    // เปิดในกรอบ sandbox ที่ไม่อนุญาต cookie
    return null;
  }
}

/** ลำดับ: URL → sessionStorage → cookie */
export function findSessionId(): string | null {
  const fromUrl = sessionIdFromUrl(window.location.search);
  if (fromUrl) return fromUrl;
  try {
    const s = sessionStorage.getItem(STORAGE_KEY);
    if (s) return s;
  } catch {
    /* storage ถูกปิด */
  }
  return readCookie(STORAGE_KEY);
}

export function rememberSessionId(id: string): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* ignore */
  }
}

export function forgetSessionId(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  // ลบ session id ออกจาก URL เพื่อไม่ให้เชื่อมต่อซ้ำอัตโนมัติ
  const url = new URL(window.location.href);
  URL_KEYS.forEach((k) => url.searchParams.delete(k));
  window.history.replaceState(null, "", url.toString());
}

export function isDemoRequested(): boolean {
  return new URLSearchParams(window.location.search).get("demo") === "1";
}
