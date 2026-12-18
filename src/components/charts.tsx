import { useEffect, useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import type { CountItem } from "../lib/report";

/* อ่านค่าสีจาก CSS variables (สลับโหมดสว่าง/มืดอัตโนมัติ) */
const VARS = ["--series-1", "--series-2", "--series-3", "--grid", "--axis", "--text-secondary", "--surface-1"] as const;
type Theme = Record<(typeof VARS)[number], string>;

function readTheme(): Theme {
  const cs = getComputedStyle(document.documentElement);
  return Object.fromEntries(VARS.map((v) => [v, cs.getPropertyValue(v).trim()])) as Theme;
}

export function useTheme(): Theme {
  const [t, setT] = useState<Theme>(readTheme);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setT(readTheme());
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return t;
}

export const fmt = (n: number) => n.toLocaleString("th-TH");
export const pct = (n: number, total: number) => (total ? `${((n / total) * 100).toFixed(1)}%` : "0%");

/* ---------------- การ์ดกราฟ + มุมมองตาราง ---------------- */

export function ChartCard(props: {
  title: string;
  sub?: string;
  table: { head: string[]; rows: (string | number)[][] };
  children: ReactNode;
  className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={`card ${props.className ?? ""}`}>
      <div className="card-head">
        <h3>{props.title}</h3>
        {props.sub && <span className="sub">{props.sub}</span>}
        <button className="btn sm right no-print" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? "กราฟ" : "ตาราง"}
        </button>
      </div>
      {asTable ? (
        <div className="table-wrap" style={{ maxHeight: 320 }}>
          <table className="data">
            <thead>
              <tr>
                {props.table.head.map((h, i) => (
                  <th key={h} className={i > 0 ? "r" : ""}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {props.table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={j > 0 ? "r" : ""}>{typeof c === "number" ? fmt(c) : c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        props.children
      )}
    </section>
  );
}

function Tip({ active, payload, label, total, title }: TooltipContentProps & { total?: number; title?: (l: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      <div className="t">{title ? title(String(label)) : String(label)}</div>
      {payload.map((p) => (
        <div key={String(p.dataKey)} className="num">
          {payload.length > 1 && (
            <i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: p.color, marginRight: 6 }} />
          )}
          {p.name && payload.length > 1 ? `${p.name}: ` : ""}
          <b>{fmt(Number(p.value))}</b> ราย{total ? ` (${pct(Number(p.value), total)})` : ""}
        </div>
      ))}
    </div>
  );
}

/* ---------------- แท่งแนวนอน (หมวดหมู่) ---------------- */

export function HBars(props: { items: CountItem[]; total: number; color?: string; colors?: string[]; labelWidth?: number }) {
  const th = useTheme();
  const height = Math.max(120, props.items.length * 34 + 20);
  if (!props.items.length) return <Empty />;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={props.items} layout="vertical" margin={{ top: 0, right: 104, left: 0, bottom: 0 }} barCategoryGap={8}>
        <XAxis type="number" hide />
        <YAxis
          type="category"
          dataKey="label"
          width={props.labelWidth ?? 170}
          tick={{ fontSize: 12.5, fill: th["--text-secondary"] }}
          tickLine={false}
          axisLine={{ stroke: th["--axis"] }}
          tickFormatter={(v: string) => (v.length > 28 ? `${v.slice(0, 27)}…` : v)}
        />
        <Tooltip cursor={{ fill: th["--grid"], opacity: 0.5 }} content={(p) => <Tip {...p} total={props.total} />} />
        <Bar
          dataKey="count"
          name="จำนวน"
          radius={[0, 4, 4, 0]}
          maxBarSize={22}
          fill={props.color ?? th["--series-1"]}
          label={{
            position: "right",
            fontSize: 12,
            fill: th["--text-secondary"],
            formatter: (v: unknown) => `${fmt(Number(v))} · ${pct(Number(v), props.total)}`,
          }}
          isAnimationActive={false}
        >
          {props.colors && props.items.map((_, i) => <Cell key={i} fill={props.colors![i]} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/* ---------------- แท่งแนวตั้ง (เวลา) ---------------- */

export function VBars(props: {
  data: object[];
  xKey: string;
  yKey: string;
  height?: number;
  xFormat?: (v: string) => string;
  tipTitle?: (v: string) => string;
  color?: string;
}) {
  const th = useTheme();
  return (
    <ResponsiveContainer width="100%" height={props.height ?? 240}>
      <BarChart data={props.data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }} barCategoryGap="18%">
        <CartesianGrid vertical={false} stroke={th["--grid"]} />
        <XAxis
          dataKey={props.xKey}
          tick={{ fontSize: 11.5, fill: th["--text-secondary"] }}
          tickLine={false}
          axisLine={{ stroke: th["--axis"] }}
          tickFormatter={props.xFormat}
          interval="preserveStartEnd"
          minTickGap={12}
        />
        <YAxis allowDecimals={false} tick={{ fontSize: 11.5, fill: th["--text-secondary"] }} tickLine={false} axisLine={false} />
        <Tooltip cursor={{ fill: th["--grid"], opacity: 0.5 }} content={(p) => <Tip {...p} title={props.tipTitle} />} />
        <Bar dataKey={props.yKey} name="จำนวน" fill={props.color ?? th["--series-1"]} radius={[4, 4, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/* ---------------- กลุ่มอายุ × เพศ ---------------- */

export function AgeSexBars(props: { data: { group: string; male: number; female: number }[] }) {
  const th = useTheme();
  return (
    <>
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={props.data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke={th["--grid"]} />
          <XAxis dataKey="group" tick={{ fontSize: 12, fill: th["--text-secondary"] }} tickLine={false} axisLine={{ stroke: th["--axis"] }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11.5, fill: th["--text-secondary"] }} tickLine={false} axisLine={false} />
          <Tooltip cursor={{ fill: th["--grid"], opacity: 0.5 }} content={(p) => <Tip {...p} title={(l) => `อายุ ${l} ปี`} />} />
          <Bar dataKey="male" name="ชาย" fill={th["--series-1"]} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          <Bar dataKey="female" name="หญิง" fill={th["--series-2"]} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
      <div className="legend">
        <span><i style={{ background: th["--series-1"] }} />ชาย</span>
        <span><i style={{ background: th["--series-2"] }} />หญิง</span>
      </div>
    </>
  );
}

export function Empty() {
  return <div className="muted small" style={{ padding: 24, textAlign: "center" }}>ไม่มีข้อมูล</div>;
}
