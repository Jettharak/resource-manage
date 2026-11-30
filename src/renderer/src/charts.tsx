import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { DashboardCharts } from '../../core/types'
import { DataTable, type Column } from './ui'

/* กราฟเขียนเป็น SVG/HTML ตรงๆ ตาม spec ใน dataviz skill:
   mark บาง (แท่ง ≤24px, มุมมน 4px เฉพาะปลายข้อมูล), เส้น 2px, ช่องว่าง/วงแหวนสี surface 2px,
   grid เป็น hairline ทึบ, ข้อความใช้ text token (ไม่ใช้สีซีรีส์), ทุกกราฟมี legend + ตารางสำรอง + tooltip ที่ keyboard ใช้ได้ */

export const ROLE_COLOR: Record<string, string> = { Dev: 'var(--series-1)', SA: 'var(--series-2)', BA: 'var(--series-3)' }
const roleColor = (r: string) => ROLE_COLOR[r] ?? 'var(--series-8)'

const fmtDay = new Intl.DateTimeFormat('th-TH-u-ca-gregory', { day: 'numeric', month: 'short' })
const fmtFull = new Intl.DateTimeFormat('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric' })
const parse = (iso: string) => new Date(`${iso}T00:00:00`)
const f1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 })

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(640)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(Math.max(280, Math.floor(el.clientWidth))))
    ro.observe(el)
    setW(Math.max(280, Math.floor(el.clientWidth)))
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

/** ticks ปัดเป็นเลขกลมๆ */
function niceTicks(maxV: number, count = 4) {
  const raw = Math.max(maxV, 0.0001) / count
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow) as number
  const max = Math.ceil(maxV / step - 1e-9) * step || step
  return { max, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, i) => +(i * step).toFixed(6)) }
}

/** แท่งที่ปลายบนมน 4px ส่วนฐานเหลี่ยม */
function topRounded(x: number, y: number, w: number, h: number, r = 4) {
  const rr = Math.min(r, h, w / 2)
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`
}

// ---------------- เปลือก ----------------
export function ChartCard(props: {
  title: string
  subtitle?: string
  legend?: ReactNode
  className?: string
  stale?: boolean
  children: ReactNode
  table?: ReactNode
}) {
  return (
    <section className={`card ${props.className ?? ''}`} style={{ opacity: props.stale ? 0.55 : 1 }}>
      <h3>{props.title}</h3>
      {props.subtitle && <p className="sub muted">{props.subtitle}</p>}
      {props.legend && <div className="legend">{props.legend}</div>}
      <div className="cardbody">{props.children}</div>
      {props.table && (
        <details className="tableview">
          <summary>ดูเป็นตาราง</summary>
          {props.table}
        </details>
      )}
    </section>
  )
}

export const LegendItem = ({ color, label, shape = 'rect' }: { color: string; label: string; shape?: 'rect' | 'line' }) => (
  <span className="legend-item">
    <i className={shape === 'line' ? 'lk' : 'sw'} style={{ background: color }} />
    {label}
  </span>
)

type Tip = { x: number; y: number; flip?: boolean; title?: string; rows: { color: string; value: string; name: string; line?: boolean }[] }
function TipBox({ tip }: { tip: Tip | null }) {
  if (!tip) return null
  return (
    <div className="tip" role="status" style={{ left: tip.x, top: tip.y, transform: tip.flip ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)' }}>
      {tip.title && <div className="tip-title">{tip.title}</div>}
      {tip.rows.map((r, i) => (
        <div className="tip-row" key={i}>
          <i className={r.line ? 'lk' : 'sw'} style={{ background: r.color }} />
          <b>{r.value}</b>
          <span>{r.name}</span>
        </div>
      ))}
    </div>
  )
}

// ---------------- 1) Capacity forecast (เส้นแบบ step รายสัปดาห์) ----------------
export function ForecastChart({ data }: { data: DashboardCharts['forecast'] }) {
  const [ref, w] = useWidth()
  const [idx, setIdx] = useState<number | null>(null)
  const H = 270
  const m = { l: 40, r: 16, t: 12, b: 28 }
  const n = data.dates.length
  const maxV = Math.max(1, ...data.roles.flatMap((r) => r.available))
  const { max, ticks } = niceTicks(maxV)
  const iw = w - m.l - m.r
  const ih = H - m.t - m.b
  const x = (i: number) => m.l + (n <= 1 ? 0 : (i * iw) / (n - 1))
  const y = (v: number) => m.t + (1 - v / max) * ih
  // ค่าในสัปดาห์ i คงอยู่จนถึงสัปดาห์ i+1 → เส้นขั้นบันได (step-after)
  const path = (vals: number[]) => vals.map((v, i) => (i === 0 ? `M${x(0)},${y(v)}` : `H${x(i)} V${y(v)}`)).join(' ')
  const every = Math.ceil(n / 7)

  const at = (i: number) => Math.min(n - 1, Math.max(0, i))
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left
    setIdx(at(Math.round(((px - m.l) / iw) * (n - 1))))
  }
  const tip: Tip | null =
    idx == null
      ? null
      : {
          x: x(idx), y: m.t + 4, flip: x(idx) > w * 0.6,
          title: fmtFull.format(parse(data.dates[idx])),
          rows: data.roles.map((r) => ({ color: roleColor(r.role), line: true, value: `${f1(r.available[idx])} FTE`, name: r.role })),
        }

  return (
    <div ref={ref} className="chartbox" onPointerLeave={() => setIdx(null)}>
      <svg
        width={w} height={H} role="img" tabIndex={0}
        aria-label="พยากรณ์ FTE ที่ว่างรายสัปดาห์ แยกตาม Role ใช้ลูกศรซ้ายขวาเพื่อดูค่าแต่ละสัปดาห์"
        onPointerMove={move}
        onFocus={() => setIdx((i) => i ?? 0)}
        onBlur={() => setIdx(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') (e.preventDefault(), setIdx((i) => at((i ?? -1) + 1)))
          if (e.key === 'ArrowLeft') (e.preventDefault(), setIdx((i) => at((i ?? 1) - 1)))
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={w - m.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis' : 'grid'} />
            <text x={m.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tick">
              {t.toLocaleString()}
            </text>
          </g>
        ))}
        {data.dates.map((d, i) =>
          i % every === 0 ? (
            <text key={d} x={x(i)} y={H - 8} textAnchor="middle" className="tick">
              {fmtDay.format(parse(d))}
            </text>
          ) : null,
        )}
        {idx != null && <line x1={x(idx)} x2={x(idx)} y1={m.t} y2={m.t + ih} className="cross" />}
        {data.roles.map((r) => (
          <path key={r.role} d={path(r.available)} fill="none" stroke={roleColor(r.role)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {idx != null &&
          data.roles.map((r) => (
            <circle key={r.role} cx={x(idx)} cy={y(r.available[idx])} r={4} fill={roleColor(r.role)} stroke="var(--panel)" strokeWidth={2} />
          ))}
      </svg>
      <TipBox tip={tip} />
    </div>
  )
}

export function ForecastTable({ data }: { data: DashboardCharts['forecast'] }) {
  type R = { date: string; v: number[] }
  const rows: R[] = data.dates.map((date, i) => ({ date, v: data.roles.map((r) => r.available[i]) }))
  const cols: Column<R>[] = [
    { head: 'สัปดาห์ที่เริ่ม', cell: (r) => r.date },
    ...data.roles.map((role, i) => ({ head: `${role.role} (FTE)`, cell: (r: R) => f1(r.v[i]), align: 'right' as const })),
  ]
  return <DataTable cols={cols} rows={rows} />
}

// ---------------- 2) Demand vs Capacity (แท่งคู่ต่อ Role) ----------------
export const MEASURE = { demand: 'var(--series-7)', capacity: 'var(--series-6)' }

export function DemandCapacityChart({ data }: { data: DashboardCharts['demandVsCapacity'] }) {
  const [ref, w] = useWidth()
  const [tip, setTip] = useState<Tip | null>(null)
  const H = 250
  const m = { l: 40, r: 12, t: 22, b: 28 }
  const { max, ticks } = niceTicks(Math.max(1, ...data.flatMap((d) => [d.requested, d.available])))
  const iw = w - m.l - m.r
  const ih = H - m.t - m.b
  const band = iw / data.length
  const bw = Math.min(24, band / 4)
  const y = (v: number) => m.t + (1 - v / max) * ih

  return (
    <div ref={ref} className="chartbox" onPointerLeave={() => setTip(null)}>
      <svg width={w} height={H} role="img" aria-label="เปรียบเทียบจำนวนคนที่ขอ กับ FTE ที่ว่าง แยกตาม Role">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={w - m.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis' : 'grid'} />
            <text x={m.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tick">
              {t.toLocaleString()}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = m.l + band * i + band / 2
          const bars = [
            { key: 'demand', v: d.requested, x: cx - bw - 1, color: MEASURE.demand, name: 'ต้องการ (คน)' },
            { key: 'capacity', v: d.available, x: cx + 1, color: MEASURE.capacity, name: 'ว่าง (FTE)' },
          ]
          return (
            <g key={d.role}>
              {bars.map((b) => (
                <g key={b.key}>
                  <path d={topRounded(b.x, y(b.v), bw, y(0) - y(b.v))} fill={b.color} />
                  {/* ตัวเลขที่หัวแท่ง (มีแค่ 6 แท่ง จึงบอกค่าได้ทุกแท่ง) */}
                  <text x={b.x + bw / 2} y={y(b.v) - 6} textAnchor="middle" className="val">
                    {f1(b.v)}
                  </text>
                  {/* พื้นที่ hover ใหญ่กว่า mark: ครึ่งแบนด์ ความสูงเต็มกราฟ */}
                  <rect
                    x={b.key === 'demand' ? cx - band / 2 : cx} y={m.t} width={band / 2} height={ih}
                    fill="transparent" tabIndex={0}
                    aria-label={`${d.role} ${b.name} ${f1(b.v)}`}
                    onPointerMove={() => setTip({ x: cx, y: m.t, flip: cx > w * 0.6, title: d.role, rows: [{ color: b.color, value: f1(b.v), name: b.name }] })}
                    onFocus={() => setTip({ x: cx, y: m.t, flip: cx > w * 0.6, title: d.role, rows: [{ color: b.color, value: f1(b.v), name: b.name }] })}
                    onBlur={() => setTip(null)}
                  />
                </g>
              ))}
              <text x={cx} y={H - 8} textAnchor="middle" className="tick">
                {d.role}
              </text>
            </g>
          )
        })}
      </svg>
      <TipBox tip={tip} />
    </div>
  )
}

export function DemandCapacityTable({ data }: { data: DashboardCharts['demandVsCapacity'] }) {
  return (
    <DataTable
      rows={data}
      cols={[
        { head: 'Role', cell: (r) => r.role },
        { head: 'ต้องการ (คน)', cell: (r) => f1(r.requested), align: 'right' },
        { head: 'ว่าง (FTE)', cell: (r) => f1(r.available), align: 'right' },
        { head: 'ส่วนต่าง', cell: (r) => (r.available - r.requested >= 0 ? `+${f1(r.available - r.requested)}` : `−${f1(r.requested - r.available)} (ขาด)`), align: 'right' },
      ]}
    />
  )
}

// ---------------- 3) Utilization รายคน ----------------
export function UtilizationBars({ data }: { data: DashboardCharts['utilization'] }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const scale = Math.max(1, ...data.map((d) => d.utilization)) // ปกติ 100%; ถ้ามีคนเกินก็ขยายแกน
  const show = (e: { clientX: number; clientY: number }, d: (typeof data)[number]) => {
    const r = box.current!.getBoundingClientRect()
    const x = e.clientX - r.left
    setTip({
      x, y: e.clientY - r.top + box.current!.scrollTop, flip: x > r.width * 0.6, title: `${d.id} · ${d.name}`,
      rows: [
        { color: 'var(--series-1)', value: `${Math.round(d.utilization * 100)}%`, name: `ใช้ไป (${d.role})` },
        { color: 'var(--track)', value: `${Math.round(Math.max(0, 1 - d.utilization) * 100)}%`, name: 'ว่าง' },
      ],
    })
  }
  if (!data.length) return <p className="muted">ไม่มีพนักงาน Active</p>
  return (
    <div ref={box} className="chartbox ubars" onPointerLeave={() => setTip(null)}>
      {data.map((d) => {
        const used = Math.min(d.utilization, 1)
        const over = Math.max(0, d.utilization - 1)
        return (
          <div
            className="urow" key={d.id} tabIndex={0}
            aria-label={`${d.name} ใช้ ${Math.round(d.utilization * 100)}%${over ? ' เกิน 100%' : ''}`}
            onPointerMove={(e) => show(e, d)}
            onFocus={(e) => { const r = e.currentTarget.getBoundingClientRect(); show({ clientX: r.left + 120, clientY: r.top + 8 }, d) }}
            onBlur={() => setTip(null)}
          >
            <span className="uname" title={d.name}>{d.name}</span>
            <span className="utrack">
              {/* พื้นที่สีอ่อน "ว่าง" ยาวแค่ 100% เสมอ ส่วนที่เกินแสดงเป็นสีแดงต่อท้าย */}
              <i className="ubase" style={{ width: `${(1 / scale) * 100}%` }} />
              <i className="ufill" style={{ width: `${(used / scale) * 100}%`, borderRadius: over > 0 ? '6px 0 0 6px' : undefined }} />
              {over > 0 && <i className="uover" style={{ width: `${(over / scale) * 100}%`, left: `calc(${(1 / scale) * 100}% + 2px)` }} />}
            </span>
            <span className="uval">
              {Math.round(d.utilization * 100)}%{over > 0 && <b className="overtag"> ▲ เกิน</b>}
            </span>
          </div>
        )
      })}
      <TipBox tip={tip} />
    </div>
  )
}

export function UtilizationTable({ data }: { data: DashboardCharts['utilization'] }) {
  return (
    <DataTable
      rows={data}
      cols={[
        { head: 'Resource', cell: (r) => `${r.id} · ${r.name}` },
        { head: 'Role', cell: (r) => r.role },
        { head: 'ใช้ไป', cell: (r) => `${Math.round(r.utilization * 100)}%`, align: 'right' },
        { head: 'ว่าง', cell: (r) => `${Math.round(Math.max(0, 1 - r.utilization) * 100)}%`, align: 'right' },
      ]}
    />
  )
}

// ---------------- 4/5) แท่งแนวนอนจัดอันดับ (ซีรีส์เดียว = สีเดียว) ----------------
export function RankBars({ data, unit = 'FTE' }: { data: { name: string; fte: number }[]; unit?: string }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const max = Math.max(...data.map((d) => d.fte), 0.0001)
  const show = (e: { clientX: number; clientY: number }, d: { name: string; fte: number }) => {
    const r = box.current!.getBoundingClientRect()
    const x = e.clientX - r.left
    setTip({ x, y: e.clientY - r.top, flip: x > r.width * 0.6, rows: [{ color: 'var(--series-1)', value: `${f1(d.fte)} ${unit}`, name: d.name }] })
  }
  if (!data.length) return <p className="muted">ไม่มีข้อมูล ณ วันที่เลือก</p>
  return (
    <div ref={box} className="chartbox rbars" onPointerLeave={() => setTip(null)}>
      {data.map((d) => (
        <div
          className="rrow" key={d.name} tabIndex={0} aria-label={`${d.name} ${f1(d.fte)} ${unit}`}
          onPointerMove={(e) => show(e, d)}
          onFocus={(e) => { const r = e.currentTarget.getBoundingClientRect(); show({ clientX: r.left + 140, clientY: r.top + 8 }, d) }}
          onBlur={() => setTip(null)}
        >
          <span className="rname" title={d.name}>{d.name}</span>
          <span className="rtrack">
            <i style={{ width: `${(d.fte / max) * 100}%` }} />
            <b>{f1(d.fte)}</b>
          </span>
        </div>
      ))}
      <TipBox tip={tip} />
    </div>
  )
}

export function RankTable({ data, head }: { data: { name: string; fte: number }[]; head: string }) {
  return (
    <DataTable
      rows={data}
      cols={[
        { head, cell: (r) => r.name },
        { head: 'FTE', cell: (r) => f1(r.fte), align: 'right' },
      ]}
    />
  )
}
