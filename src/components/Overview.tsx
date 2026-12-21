import type { ErSummary } from "../lib/report";
import { thaiDate } from "../lib/report";
import type { TimeKind } from "../lib/erQuery";
import type { ErVisit } from "../lib/types";
import { AgeSexBars, ChartCard, fmt, HBars, pct, useTheme, VBars } from "./charts";
import { WaitTimes } from "./WaitTimes";

export function Overview({ s, visits, timeColumns, onConfigureTime }: {
  s: ErSummary;
  visits: ErVisit[];
  timeColumns: Record<TimeKind, string | null>;
  onConfigureTime?: () => void;
}) {
  const th = useTheme();
  const knownTriage = s.triage.reduce((a, t) => a + t.count, 0);
  const longRange = s.daily.length > 45;

  return (
    <>
      <div className="grid kpis">
        <Kpi hero label="ผู้ป่วย ER ทั้งหมด" value={fmt(s.total)} foot={`${fmt(s.uniquePatients)} คน (HN ไม่ซ้ำ)`} />
        <Kpi label="เฉลี่ยต่อวัน" value={s.avgPerDay.toFixed(1)} foot={`${fmt(s.days)} วัน`} />
        <Kpi label="Admit" value={fmt(s.admitted)} foot={`${pct(s.admitted, s.total)} ของผู้ป่วย ER`} />
        <Kpi label="ส่งต่อ (Refer out)" value={fmt(s.referred)} foot={`${pct(s.referred, s.total)} ของผู้ป่วย ER`} />
        <Kpi
          label="วิกฤต + ฉุกเฉินเร่งด่วน"
          value={fmt((s.triage[0]?.count ?? 0) + (s.triage[1]?.count ?? 0))}
          foot="ระดับ 1–2"
        />
      </div>

      <section className="card" style={{ marginBottom: 12 }}>
        <div className="card-head">
          <h3>ระดับการคัดกรอง (Triage)</h3>
          <span className="sub">
            คัดกรองแล้ว {fmt(knownTriage)} ราย{s.triageUnknown ? ` · ไม่ระบุระดับ ${fmt(s.triageUnknown)} ราย` : ""}
          </span>
        </div>
        <div className="triage">
          {s.triage.map((t) => (
            <div key={t.key} className={`t l${t.key}`} style={{ ["--c" as string]: `var(--triage-${t.key})` }}>
              <div className="lv">
                <span className="badge">{t.key}</span>
                {t.label}
              </div>
              <div className="n num">{fmt(t.count)}</div>
              <div className="pct">{pct(t.count, knownTriage)}</div>
            </div>
          ))}
        </div>
      </section>

      <div style={{ marginBottom: 12 }}>
        <WaitTimes
          rows={visits}
          doctorColumn={timeColumns.doctor}
          triageColumn={timeColumns.triage}
          onConfigure={onConfigureTime}
        />
      </div>

      <div className="grid cols-2" style={{ marginBottom: 12 }}>
        <ChartCard
          title="จำนวนผู้ป่วยรายวัน"
          sub={`${thaiDate(s.daily[0]?.date ?? "")} – ${thaiDate(s.daily[s.daily.length - 1]?.date ?? "")}`}
          table={{ head: ["วันที่", "จำนวน"], rows: s.daily.map((d) => [thaiDate(d.date), d.count]) }}
        >
          <VBars
            data={s.daily}
            xKey="date"
            yKey="count"
            xFormat={(v) => thaiDate(v, false)}
            tipTitle={(v) => thaiDate(v)}
            color={th["--series-1"]}
          />
          {longRange && <div className="muted small">แสดง {fmt(s.daily.length)} วัน</div>}
        </ChartCard>

        <ChartCard
          title="ช่วงเวลาที่มารับบริการ"
          sub="ตามชั่วโมงที่ลงทะเบียน"
          table={{ head: ["ช่วงเวลา", "จำนวน"], rows: s.hourly.map((h) => [`${h.label}–${h.label.slice(0, 2)}:59`, h.count]) }}
        >
          <VBars
            data={s.hourly}
            xKey="label"
            yKey="count"
            height={190}
            xFormat={(v) => v.slice(0, 2)}
            tipTitle={(v) => `${v}–${v.slice(0, 2)}:59 น.`}
            color={th["--series-1"]}
          />
          <div className="shifts" style={{ marginTop: 8 }}>
            {s.shifts.map((x) => (
              <div className="s" key={x.key}>
                <div className="muted small">{x.label}</div>
                <div className="n num">{fmt(x.count)}</div>
                <div className="muted small">{pct(x.count, s.total)}</div>
              </div>
            ))}
          </div>
        </ChartCard>
      </div>

      <div className="grid cols-3" style={{ marginBottom: 12 }}>
        <ChartCard
          title="ประเภทผู้ป่วยฉุกเฉิน"
          table={{ head: ["ประเภท", "จำนวน"], rows: s.emergencyType.map((i) => [i.label, i.count]) }}
        >
          <HBars items={s.emergencyType} total={s.total} labelWidth={120} />
        </ChartCard>
        <ChartCard
          title="การจำหน่ายจาก ER"
          table={{ head: ["การจำหน่าย", "จำนวน"], rows: s.disposition.map((i) => [i.label, i.count]) }}
        >
          <HBars items={s.disposition} total={s.total} labelWidth={130} />
        </ChartCard>
        <ChartCard
          title="สิทธิการรักษา"
          table={{ head: ["สิทธิ", "จำนวน"], rows: s.pttype.map((i) => [i.label, i.count]) }}
        >
          <HBars items={s.pttype} total={s.total} labelWidth={150} />
        </ChartCard>
      </div>

      <div className="grid cols-2">
        <ChartCard
          title="10 อันดับการวินิจฉัยหลัก"
          sub="ICD-10 (pdx)"
          table={{ head: ["การวินิจฉัย", "จำนวน"], rows: s.topDiagnosis.map((i) => [i.label, i.count]) }}
        >
          <HBars items={s.topDiagnosis} total={s.total} labelWidth={240} />
        </ChartCard>
        <ChartCard
          title="กลุ่มอายุและเพศ"
          table={{
            head: ["กลุ่มอายุ (ปี)", "ชาย", "หญิง", "ไม่ระบุเพศ"],
            rows: s.ageSex.map((a) => [a.group, a.male, a.female, a.unknown]),
          }}
        >
          <AgeSexBars data={s.ageSex} />
        </ChartCard>
      </div>
    </>
  );
}

function Kpi(p: { label: string; value: string; foot?: string; hero?: boolean }) {
  return (
    <div className={`card kpi ${p.hero ? "hero brand" : ""}`}>
      <div className="label">{p.label}</div>
      <div className="value">{p.value}</div>
      {p.foot && <div className="foot">{p.foot}</div>}
    </div>
  );
}
