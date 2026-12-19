/** หนึ่งแถว = ผู้ป่วยหนึ่ง visit ที่ลงทะเบียนห้องฉุกเฉิน (er_regist) */
export interface ErVisit {
  vn: string;
  hn: string;
  /** YYYY-MM-DD (ค.ศ.) */
  vstdate: string;
  /** HH:MM:SS หรือ null */
  vsttime: string | null;
  fname: string | null;
  lname: string | null;
  /** '1' = ชาย, '2' = หญิง */
  sex: string | null;
  age_y: number | null;
  pttype: string | null;
  pttype_name: string | null;
  emergency_type: string | null;
  emergency_type_name: string | null;
  /** ระดับคัดกรอง (1 = Resuscitation … 5 = Non-urgent) */
  triage_level: string | null;
  triage_name: string | null;
  er_pt_type_name: string | null;
  dch_type: string | null;
  dch_type_name: string | null;
  pdx: string | null;
  pdx_name: string | null;
  /** มี AN = ถูก admit */
  an: string | null;
  /** 1 = ส่งต่อ (มีใน referout) */
  refer_out: number;
  /** เวลาเป็นนาทีนับจาก 00:00 ของ vstdate (อาจเกิน 1440 ถ้าข้ามวัน) */
  arrive_min: number | null;
  triage_min: number | null;
  doctor_min: number | null;
}

export interface DateRange {
  /** YYYY-MM-DD */
  from: string;
  /** YYYY-MM-DD */
  to: string;
}

export type DatabaseType = "MariaDB" | "PostgreSQL";

/** คอลัมน์ที่พบจริงในฐานข้อมูล: table -> set ของชื่อคอลัมน์ (ตัวพิมพ์เล็ก) */
export type SchemaMap = Record<string, Set<string>>;
