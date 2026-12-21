import { useCallback, useEffect, useRef, useState } from "react";
import type { ErDataSource } from "../lib/dataSource";
import { explainError } from "../lib/dataSource";
import { DEFAULT_PROD_SETTINGS, staffKey, type ProdSettings, type StaffCount, type StaffMap } from "../lib/productivity";
import type { Shift } from "../lib/report";
import { clearLocalStaff, localStaffEntries, LocalStaffStore, type StaffStore } from "../lib/staffStore";

export interface StaffingStatus {
  kind: StaffStore["kind"];
  where: string;
  loading: boolean;
  saving: boolean;
  /** ข้อความผิดพลาดล่าสุด (อ่านหรือบันทึก) */
  error: string;
  savedAt: Date | null;
  /** ใช้ sys_var ไม่ได้ จึงเก็บในเครื่องแทน */
  fellBack: boolean;
}

const SAVE_DELAY = 700;

/**
 * อัตรากำลังและค่าตั้ง Productivity จากที่เก็บกลาง (sys_var ของ HOSxP) หรือเบราว์เซอร์
 * - แก้ตัวเลขแล้วแสดงผลทันที และบันทึกหลังหยุดพิมพ์ครู่หนึ่ง
 * - อ่านใหม่เมื่อช่วงวันที่หรือ reloadKey เปลี่ยน (เช่น รีเฟรชข้อมูลเวร) เพื่อเห็นค่าที่เครื่องอื่นบันทึก
 */
export function useStaffing(ds: ErDataSource, from: string, to: string, reloadKey: unknown = 0) {
  const [store, setStore] = useState<StaffStore>(ds.staffStore);
  const [settings, setSettingsState] = useState<ProdSettings>(DEFAULT_PROD_SETTINGS);
  const [staffMap, setStaffMapState] = useState<StaffMap>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(0);
  const [readError, setReadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [fellBack, setFellBack] = useState(false);
  const timers = useRef(new Map<string, number>());
  const req = useRef(0);

  useEffect(() => setStore(ds.staffStore), [ds]);

  const load = useCallback(async () => {
    const id = ++req.current;
    setLoading(true);
    try {
      const [s, m] = await Promise.all([store.loadSettings(), store.loadStaff(from, to)]);
      if (id !== req.current) return;
      setSettingsState(s);
      // เวรที่กำลังรอบันทึกให้คงค่าที่เพิ่งพิมพ์ไว้
      setStaffMapState((prev) => {
        const next = { ...m };
        for (const k of timers.current.keys()) if (k !== "settings" && k in prev) next[k] = prev[k];
        return next;
      });
      setReadError("");
    } catch (e) {
      if (id !== req.current) return;
      if (store.kind === "hosxp") {
        // ใช้ sys_var ไม่ได้ (ไม่มีสิทธิ์/เวอร์ชันไม่รองรับ) → เก็บในเครื่องแทน และแจ้งผู้ใช้
        setFellBack(true);
        setReadError(`อ่านอัตรากำลังจากฐานข้อมูล HOSxP ไม่ได้: ${explainError(e)}`);
        setStore(new LocalStaffStore("เบราว์เซอร์เครื่องนี้ (ใช้ฐานข้อมูลกลางไม่ได้)"));
      } else setReadError(explainError(e));
    } finally {
      if (id === req.current) setLoading(false);
    }
  }, [store, from, to]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const schedule = (key: string, job: () => Promise<void>, onFail: () => void) => {
    const old = timers.current.get(key);
    if (old) window.clearTimeout(old);
    timers.current.set(
      key,
      window.setTimeout(async () => {
        timers.current.delete(key);
        setSaving((n) => n + 1);
        try {
          await job();
          setSavedAt(new Date());
          setSaveError("");
        } catch (e) {
          setSaveError(`บันทึกไม่สำเร็จ (ค่าที่แก้ถูกยกเลิก): ${explainError(e)}${store.kind === "hosxp" ? " — ผู้ใช้ต้องมีสิทธิ์ตั้งค่าตัวแปรระบบ HOSxP" : ""}`);
          onFail();
        } finally {
          setSaving((n) => n - 1);
        }
      }, SAVE_DELAY),
    );
  };

  const setStaff = (date: string, shift: Shift, staff: StaffCount | null) => {
    const k = staffKey(date, shift);
    setStaffMapState((m) => {
      const next = { ...m };
      if (staff) next[k] = staff;
      else delete next[k];
      return next;
    });
    schedule(k, () => store.saveShift(date, shift, staff), () => void load());
  };

  const setSettings = (s: ProdSettings) => {
    setSettingsState(s);
    schedule("settings", () => store.saveSettings(s), () => void load());
  };

  /** ย้ายค่าที่เคยบันทึกในเบราว์เซอร์นี้ขึ้นฐานข้อมูลกลาง */
  const localEntries = store.kind === "hosxp" ? localStaffEntries() : {};
  const migrateLocal = async () => {
    setSaving((n) => n + 1);
    try {
      for (const [k, v] of Object.entries(localEntries)) {
        const [date, shift] = k.split("|") as [string, Shift];
        await store.saveShift(date, shift, v);
      }
      clearLocalStaff();
      setSavedAt(new Date());
      await load();
    } catch (e) {
      setSaveError(`ย้ายข้อมูลไม่สำเร็จ: ${explainError(e)}`);
    } finally {
      setSaving((n) => n - 1);
    }
  };

  const status: StaffingStatus = { kind: store.kind, where: store.where, loading, saving: saving > 0, error: saveError || readError, savedAt, fellBack };
  return { settings, setSettings, staffMap, setStaff, status, reload: load, localCount: Object.keys(localEntries).length, migrateLocal };
}
