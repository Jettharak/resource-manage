import { useEffect, useRef, useState, type ReactNode } from 'react'

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<string>()
  const [tick, setTick] = useState(0)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let live = true
    setLoading(true)
    fn().then(
      (d) => live && (setData(d), setError(undefined), setLoading(false)),
      (e) => live && (setError(String(e.message ?? e)), setLoading(false)),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  return { data, error, loading, reload: () => setTick((t) => t + 1) }
}

export function useDebounced<T>(v: T, ms = 250) {
  const [d, setD] = useState(v)
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms)
    return () => clearTimeout(t)
  }, [v, ms])
  return d
}

export const pct = (n: number | null | undefined) => (n == null ? '' : `${Math.round(n * 100)}%`)

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="backdrop" onMouseDown={onClose}>
      <div className={wide ? 'modal wide' : 'modal'} onMouseDown={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  )
}

export interface Field {
  key: string
  label: string
  type?: 'text' | 'date' | 'number' | 'select' | 'pct'
  /** string ธรรมดา (value = label) หรือแยก value/label */
  options?: readonly (string | { value: string; label: string })[]
  /** ข้อความของตัวเลือกว่าง (เมื่อไม่ใช่ required) */
  emptyLabel?: string
  required?: boolean
  readOnly?: boolean
  /** กินเต็มความกว้าง 2 คอลัมน์ */
  wide?: boolean
}

/** ฟอร์มแก้ไขแบบ generic; pct แสดงเป็น % แต่เก็บเป็น 0–1 */
export function EditDialog<T extends Record<string, any>>(props: {
  title: string
  fields: Field[]
  initial: T
  onSave: (v: T) => Promise<string[] | void>
  onClose: () => void
  onDelete?: () => Promise<void>
  /** เมื่อค่าช่องหนึ่งเปลี่ยน คืนค่าช่องอื่นที่ต้องกรอกให้อัตโนมัติ (เช่น เลือก Demand แล้วเติม Project/ทีม) */
  onFieldChange?: (key: string, value: string, current: Record<string, any>) => Record<string, any> | void
}) {
  const [v, setV] = useState<Record<string, any>>(props.initial)
  const [err, setErr] = useState<string>()
  const [warn, setWarn] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLDivElement>(null)
  useEffect(() => void first.current?.querySelector('input,select')?.dispatchEvent(new Event('focus')), [])

  const set = (k: string, x: unknown) =>
    setV((p) => {
      const next = { ...p, [k]: x }
      const patch = props.onFieldChange?.(k, String(x ?? ''), next)
      return patch ? { ...next, ...patch } : next
    })
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setErr(undefined)
    try {
      await fn()
    } catch (e: any) {
      setErr(e.message ?? String(e))
      setBusy(false)
    }
  }
  const save = () =>
    run(async () => {
      const out: Record<string, any> = { ...v }
      for (const f of props.fields) {
        if (f.type === 'pct') out[f.key] = Number(out[f.key]) > 1 ? Number(out[f.key]) / 100 : Number(out[f.key])
        if (f.type === 'number') out[f.key] = Number(out[f.key])
        if (f.type === 'date' && !out[f.key]) out[f.key] = null
      }
      const w = await props.onSave(out as T)
      if (w && w.length) {
        setWarn(w) // บันทึกแล้วแต่มีคำเตือน
        setBusy(false)
      } else props.onClose()
    })

  return (
    <Modal title={props.title} onClose={props.onClose}>
      <div className="form" ref={first}>
        {props.fields.map((f) => (
          <label key={f.key} className={f.wide ? 'span2' : undefined}>
            <span>
              {f.label}
              {f.required && ' *'}
            </span>
            {f.type === 'select' ? (
              <select value={v[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}>
                {!f.required && <option value="">{f.emptyLabel}</option>}
                {f.options!.map((o) => {
                  const { value, label } = typeof o === 'string' ? { value: o, label: o } : o
                  return (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  )
                })}
              </select>
            ) : (
              <input
                type={f.type === 'date' ? 'date' : f.type === 'number' || f.type === 'pct' ? 'number' : 'text'}
                step={f.type === 'pct' ? 5 : undefined}
                readOnly={f.readOnly}
                value={f.type === 'pct' && v[f.key] != null && Number(v[f.key]) <= 1 ? Math.round(Number(v[f.key]) * 100) : (v[f.key] ?? '')}
                onChange={(e) => set(f.key, e.target.value)}
              />
            )}
          </label>
        ))}
      </div>
      {err && <p className="error">{err}</p>}
      {warn.length > 0 && (
        <p className="warn">
          บันทึกแล้ว แต่มีคำเตือน:
          <br />
          {warn.join(' • ')}
        </p>
      )}
      <div className="actions">
        {props.onDelete && !warn.length && (
          <button className="danger" disabled={busy} onClick={() => confirm('ลบรายการนี้?') && run(async () => (await props.onDelete!(), props.onClose()))}>
            ลบ
          </button>
        )}
        <span style={{ flex: 1 }} />
        {warn.length > 0 ? (
          <button onClick={props.onClose}>ปิด</button>
        ) : (
          <>
            <button onClick={props.onClose}>ยกเลิก</button>
            <button className="primary" disabled={busy} onClick={save}>
              บันทึก
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}

export interface Column<R> {
  head: string
  cell: (r: R) => ReactNode
  align?: 'right'
}

export function DataTable<R>({ cols, rows, onRowClick, fill }: { cols: Column<R>[]; rows: R[]; onRowClick?: (r: R) => void; fill?: boolean }) {
  return (
    <div className={fill ? 'tablewrap grow' : 'tablewrap'}>
      <table>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.head} style={{ textAlign: c.align }}>
                {c.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} onClick={() => onRowClick?.(r)} className={onRowClick ? 'click' : ''}>
              {cols.map((c) => (
                <td key={c.head} style={{ textAlign: c.align }}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={cols.length} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                ไม่มีข้อมูล
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

export const PAGE_SIZES = [25, 50, 100, 200] as const

/** จำนวนแถวต่อหน้า จำไว้ใน localStorage (ใช้ไม่ได้ก็ไม่เป็นไร) */
export function usePageSize(): [number, (n: number) => void] {
  const [n, setN] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('pageSize'))
      return (PAGE_SIZES as readonly number[]).includes(v) ? v : 50
    } catch {
      return 50
    }
  })
  return [
    n,
    (v) => {
      setN(v)
      try {
        localStorage.setItem('pageSize', String(v))
      } catch {
        /* ignore */
      }
    },
  ]
}

export function Pager(props: { offset: number; total: number; size: number; onChange: (offset: number) => void; onSize: (n: number) => void }) {
  const { offset, total, size } = props
  const pages = Math.max(1, Math.ceil(total / size))
  const page = Math.min(pages, Math.floor(offset / size) + 1)
  const go = (p: number) => props.onChange((Math.min(pages, Math.max(1, p)) - 1) * size)
  return (
    <div className="pager">
      <span className="muted">
        {total ? `${(page - 1) * size + 1}–${Math.min(page * size, total)} จาก ${total.toLocaleString()} รายการ` : '0 รายการ'}
      </span>
      <span style={{ flex: 1 }} />
      <label className="muted">
        แถว/หน้า{' '}
        <select value={size} onChange={(e) => props.onSize(Number(e.target.value))}>
          {PAGE_SIZES.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <button disabled={page <= 1} onClick={() => go(1)} title="หน้าแรก">
        «
      </button>
      <button disabled={page <= 1} onClick={() => go(page - 1)} title="ก่อนหน้า">
        ‹
      </button>
      <span>
        หน้า{' '}
        <input
          key={page}
          className="pageinput"
          type="number"
          min={1}
          max={pages}
          defaultValue={page}
          onKeyDown={(e) => e.key === 'Enter' && go(Number((e.target as HTMLInputElement).value) || 1)}
          onBlur={(e) => go(Number(e.target.value) || page)}
        />{' '}
        / {pages.toLocaleString()}
      </span>
      <button disabled={page >= pages} onClick={() => go(page + 1)} title="ถัดไป">
        ›
      </button>
      <button disabled={page >= pages} onClick={() => go(pages)} title="หน้าสุดท้าย">
        »
      </button>
    </div>
  )
}

export interface FilterDef {
  key: string
  label: string
  type?: 'select' | 'text' | 'number' | 'date'
  options?: readonly string[]
  placeholder?: string
}
export type Filters = Record<string, string>

/** แผงตัวกรองละเอียด: ปุ่มเปิด/ปิด + จำนวนตัวกรองที่ใช้อยู่ + ล้างทั้งหมด */
export function FilterPanel(props: { defs: FilterDef[]; value: Filters; onChange: (f: Filters) => void; open: boolean; onToggle: () => void }) {
  const active = props.defs.filter((d) => (props.value[d.key] ?? '') !== '')
  return (
    <>
      <button className={active.length ? 'primary' : ''} onClick={props.onToggle} aria-expanded={props.open}>
        ตัวกรอง{active.length ? ` (${active.length})` : ''} {props.open ? '▴' : '▾'}
      </button>
      {active.length > 0 && <button onClick={() => props.onChange({})}>ล้างตัวกรอง</button>}
    </>
  )
}

export function FilterFields(props: { defs: FilterDef[]; value: Filters; onChange: (f: Filters) => void }) {
  const set = (k: string, v: string) => props.onChange({ ...props.value, [k]: v })
  return (
    <div className="filters">
      {props.defs.map((d) => (
        <label key={d.key}>
          <span>{d.label}</span>
          {d.type === 'select' ? (
            <select value={props.value[d.key] ?? ''} onChange={(e) => set(d.key, e.target.value)}>
              <option value="">ทั้งหมด</option>
              {d.options?.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          ) : (
            <input
              type={d.type ?? 'text'}
              min={d.type === 'number' ? 0 : undefined}
              placeholder={d.placeholder}
              value={props.value[d.key] ?? ''}
              onChange={(e) => set(d.key, e.target.value)}
            />
          )}
        </label>
      ))}
    </div>
  )
}
