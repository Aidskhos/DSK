# ระบบรายงานห้องฉุกเฉิน (ER Report) สำหรับ HOSxP

เว็บแอปรายงานผู้ป่วยห้องฉุกเฉิน ดึงข้อมูลจากฐานข้อมูล **HOSxP** ผ่าน **BMS Session API**
พัฒนาตามแนวทางคู่มือ *BMS Marketplace และ BMS Developer Portal* (บริษัท บางกอกเมดิคอล ซอฟต์แวร์ จำกัด)
เพื่อนำขึ้น BMS Developer Portal และเผยแพร่เป็น Add-on แบบ **Standalone** บน BMS Marketplace

## ความสามารถ

| แท็บ | รายละเอียด |
|---|---|
| **ภาพรวม** | จำนวนผู้ป่วย ER, เฉลี่ยต่อวัน, Admit, ส่งต่อ (Refer out), ระดับคัดกรอง 1–5, จำนวนรายวัน, ช่วงเวลา/เวร (เช้า-บ่าย-ดึก), ประเภทฉุกเฉิน, การจำหน่าย, สิทธิการรักษา, 10 อันดับโรค (ICD-10), กลุ่มอายุ × เพศ — ทุกกราฟกด "ตาราง" ดูตัวเลขได้ |
| **รายชื่อผู้ป่วย** | ค้นหา HN/VN/ชื่อ/ICD-10, กรองระดับคัดกรอง/Admit/ส่งต่อ, ส่งออก CSV (เปิดใน Excel ภาษาไทยได้) |
| **ตรวจสอบฐานข้อมูล** | ตรวจว่าตาราง/คอลัมน์ที่รายงานใช้มีอยู่จริงในฐานข้อมูลของโรงพยาบาล, แสดง SQL ที่ใช้, ช่องทดสอบ SQL (อ่านอย่างเดียว) |

- ช่วงวันที่: วันนี้ / เมื่อวาน / 7 วัน / 30 วัน / เดือนนี้ / เดือนก่อน / ปีงบประมาณ / กำหนดเอง
- รองรับ HOSxP ทั้ง **MariaDB/MySQL** และ **PostgreSQL** (ใช้ SQL มาตรฐานเท่านั้น)
- ธีมเดียวกับระบบ ERP โรงพยาบาลดอยสะเก็ด: ฟอนต์ Anuphan, สี primary ชมพู `#bf1a62` / secondary เหลืองอำพัน (ตัวแปรสีอยู่ที่ `src/styles.css`)
- พิมพ์รายงาน (A4 แนวนอน)
- โหมดสาธิต `?demo=1` ใช้ข้อมูลจำลอง (มีป้ายเตือนชัดเจน) สำหรับทดลองหน้าจอโดยไม่ต้องเชื่อมฐานข้อมูล

## การเชื่อมต่อ HOSxP (BMS Session)

1. HOSxP ออก **BMS Session ID** (GUID) ให้ผู้ใช้ที่ login ด้วย ProviderID และมีสิทธิ์กลุ่ม *BMS Cloud Service*
2. แอปรับรหัสจาก URL `?bms-session-id=<GUID>` (BMS Marketplace / BMS Dashboard / Welcome Screen ส่งมาให้อัตโนมัติ) หรือให้ผู้ใช้กรอกเอง
3. แอปใช้ไลบรารี [`bms-session-client`](https://www.npmjs.com/package/bms-session-client) แลกรหัสที่ `https://hosxp.net/phapi/PasteJSON` เพื่อรับ URL ของ API และ token แล้วคิวรีผ่าน `/api/sql` (อ่านอย่างเดียว, ผูกพารามิเตอร์ฝั่งเซิร์ฟเวอร์)
4. เซสชันมีอายุ ~10 ชั่วโมง; ชื่อ/เลขบัตรอาจถูกปิดบังบางส่วนโดยเซิร์ฟเวอร์ตาม PDPA

แอป **ไม่เก็บรหัสผ่านฐานข้อมูล** และไม่เขียนข้อมูลลง HOSxP

## ตารางที่ใช้

| ตาราง | ใช้ทำอะไร | บังคับ |
|---|---|---|
| `er_regist` | ทะเบียนผู้ป่วย ER (ประเภท, ระดับคัดกรอง, การจำหน่าย) | ✓ |
| `ovst` | visit: วันที่/เวลา, HN, AN, สิทธิ | ✓ |
| `patient` | เพศ, ชื่อ | |
| `vn_stat` | อายุ, การวินิจฉัยหลัก (pdx) | |
| `pttype`, `er_emergency_type`, `er_emergency_level`, `er_pt_type`, `er_dch_type`, `icd101` | ชื่อรหัส | |
| `referout` | การส่งต่อ | |

ก่อนดึงข้อมูล แอปจะ `DESCRIBE` ตารางเหล่านี้ (หรือ `information_schema` บน PostgreSQL)
หากไม่พบตาราง/คอลัมน์ใดที่ไม่บังคับ จะใส่ `NULL` แทนและแสดงเป็น "ไม่ระบุ" แทนการ error ทั้งรายงาน
ตรรกะอยู่ที่ `src/lib/erQuery.ts` — ปรับชื่อคอลัมน์ได้ที่นี่หากโครงสร้างของโรงพยาบาลต่างออกไป

ข้อมูลถูกดึงทีละ 2,000 แถว สูงสุด 30,000 แถวต่อการค้นหา แล้วสรุปผลในเบราว์เซอร์

## พัฒนาบนเครื่อง

```bash
npm install
npm run dev          # http://localhost:5173/?demo=1  หรือ  ?bms-session-id=<GUID>
npm test             # unit tests (vitest)
npm run build        # สร้างไฟล์ใน dist/
```

สำหรับทดสอบกับ API จำลอง ตั้ง `VITE_BMS_VALIDATION_URL` ให้ชี้ไปยัง endpoint แทน `https://hosxp.net/phapi/PasteJSON` (ใช้ตอนพัฒนาเท่านั้น)

## นำขึ้น BMS Developer Portal (ตามคู่มือ)

1. HOSxP › Application › Tools › BMS Cloud › **Developer Portal**
2. **นำเข้า Repo** (หรือ เขียนโค้ด › เลือก Repository) ด้วยโค้ดชุดนี้ แล้ว `commit and push code` / `merge to main`
3. **+ สร้างแอปใหม่** › ตั้งชื่อ (อังกฤษพิมพ์เล็ก/ตัวเลข/ขีดกลาง เช่น `er-report`) › เลือก Repository, branch `main`, พอร์ต **80 — Nginx/Static** (มี `Dockerfile` + `nginx.conf` ให้แล้ว) › เปิด auto-deploy › **บิลด์และสร้าง**
4. ทดสอบจากลิงก์ `https://er-report-<รหัสหน่วยบริการ>.kube.bmscloud.in.th`
5. BMS Marketplace › นักพัฒนา › **Add-on ของฉัน › + สร้าง Add-on ใหม่**
   - ประเภท: **Standalone** (โมดูล *System — Welcome Screen* ได้ตามต้องการ)
   - URL ของ Add-on: ลิงก์จากข้อ 4, กรอกนโยบาย PDPA, เลือกรูปแบบค่าบริการ › **สร้าง Add-on** › **ส่งตรวจสอบ**
6. ผู้ดูแลระบบอนุมัติแล้ว โรงพยาบาลเปิดใช้งานได้จาก BMS Marketplace และเรียกจาก BMS-HOSxP Dashboard / Welcome Screen

> หาก Add-on ควรอ่านจากเซิร์ฟเวอร์สำรอง ตั้งค่าได้ที่ HOSxP › Tools › System › System setting › *บังคับส่งข้อมูลออก (Export) จากฐานข้อมูล Slave*

## โครงสร้างโค้ด

```
src/
  App.tsx                 หน้าหลัก, ช่วงวันที่, แท็บ
  lib/dataSource.ts       เชื่อม BMS Session / โหมดสาธิต, ดึงข้อมูลเป็นหน้า
  lib/erQuery.ts          สร้าง SQL ตามโครงสร้างตารางที่พบจริง
  lib/report.ts           สรุปผล (เวร, คัดกรอง, อันดับโรค, CSV)
  lib/session.ts          อ่าน BMS Session ID จาก URL/storage
  components/             กราฟ, รายชื่อ, ตรวจสอบฐานข้อมูล, หน้าเชื่อมต่อ
  mock/demoData.ts        ข้อมูลจำลองสำหรับ ?demo=1
```
