import { useRef, useState, type ReactNode } from 'react'
import { ALLOC_STATUS, DEMAND_STATUS, EMP_STATUS, PRIORITIES, ROLES } from '../../core/types'
import type { Allocation, Demand, DemandLine, Resource, Team } from '../../core/types'
import { api } from './api'
import { DemandDialog } from './demand'
import { ChartCard, DemandCapacityChart, DemandCapacityTable, ForecastChart, ForecastTable, LegendItem, MEASURE, RankBars, RankTable, ROLE_COLOR, UtilizationBars, UtilizationTable } from './charts'
import { Column, DataTable, EditDialog, Field, FilterDef, FilterFields, FilterPanel, Filters, Pager, pct, useAsync, useDebounced, usePageSize } from './ui'

const today = () => new Date().toLocaleDateString('sv-SE') // YYYY-MM-DD ตามเวลาเครื่อง

function Search({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <input className="search" placeholder="ค้นหา…" value={value} onChange={(e) => onChange(e.target.value)} />
}

const Bar = ({ v }: { v: number }) => (
  <span className="bar">
    <i style={{ width: `${Math.min(100, v * 100)}%` }} className={v > 1 ? 'over' : ''} />
  </span>
)

// ---------------- Dashboard ----------------
export function Dashboard() {
  const [asOf, setAsOf] = useState(today())
  const [months, setMonths] = useState<3 | 6 | 12>(6)
  const [planned, setPlanned] = useState(false)
  const { data: d, error } = useAsync(() => api.dashboard(asOf), [asOf])
  const { data: c, loading: cLoading, error: cError } = useAsync(() => api.dashboardCharts({ asOf, months, includePlanned: planned }), [asOf, months, planned])
  if (error) return <p className="error">{error}</p>
  if (!d) return <p className="muted">กำลังโหลด…</p>
  const kpi = (label: string, v: string | number) => (
    <div className="kpi">
      <b>{v}</b>
      <span>{label}</span>
    </div>
  )
  return (
    <div className="scroll">
      <div className="toolbar">
        <label>
          As of Date <input type="date" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} />
        </label>
        <span className="seg" role="group" aria-label="ช่วงพยากรณ์">
          {([3, 6, 12] as const).map((m) => (
            <button key={m} className={m === months ? 'on' : ''} onClick={() => setMonths(m)}>
              {m} เดือน
            </button>
          ))}
        </span>
        <label className="checkrow">
          <input type="checkbox" checked={planned} onChange={(e) => setPlanned(e.target.checked)} />
          พยากรณ์รวมงาน Planned
        </label>
        <span className="muted">นับ Allocation สถานะ Active ที่ Start ≤ As of ≤ End</span>
      </div>
      <div className="kpis">
        {kpi('Active Resources', d.activeResources)}
        {kpi('Fully Allocated', d.fullyAllocated)}
        {kpi('มี Capacity เหลือ (คน)', d.withCapacity)}
        {kpi('Available FTE', d.availableFte.toFixed(1))}
      </div>
      {cError && <p className="error">{cError}</p>}
      {c && (
        <div className="charts">
          <ChartCard
            className="wide" stale={cLoading} title="พยากรณ์ Capacity: FTE ที่ว่างล่วงหน้า"
            subtitle={`รายสัปดาห์ นับจาก ${asOf} · ${planned ? 'รวมงาน Planned' : 'เฉพาะงาน Active'} · ใช้ดูว่าคนจะว่างเมื่อไหร่`}
            legend={c.forecast.roles.map((r) => <LegendItem key={r.role} shape="line" color={ROLE_COLOR[r.role] ?? 'var(--series-8)'} label={r.role} />)}
            table={<ForecastTable data={c.forecast} />}
          >
            <ForecastChart data={c.forecast} />
          </ChartCard>
          <ChartCard
            stale={cLoading} title="Demand vs Capacity"
            subtitle="ต้องการ = จำนวนที่ยังขาด (ที่ขอ − ที่ assign แล้ว) ของ Demand ที่ยังเปิด (New / Reviewing / Partially Filled) นับ 1 คน ≈ 1 FTE · ว่าง = Available FTE ณ As of Date"
            legend={[<LegendItem key="d" color={MEASURE.demand} label="ต้องการ (คน)" />, <LegendItem key="c" color={MEASURE.capacity} label="ว่าง (FTE)" />]}
            table={<DemandCapacityTable data={c.demandVsCapacity} />}
          >
            <DemandCapacityChart data={c.demandVsCapacity} />
            {c.demandVsCapacity.every((r) => r.requested === 0) && <p className="muted">ไม่มี Demand ที่ยังเปิดอยู่ในขณะนี้</p>}
          </ChartCard>
          <ChartCard
            stale={cLoading} title="Utilization รายคน" subtitle={`ณ ${c.asOf} · เรียงจากใช้มากไปน้อย · เส้นแดง = เกิน 100%`}
            legend={[<LegendItem key="u" color="var(--series-1)" label="ใช้ไป" />, <LegendItem key="a" color="var(--track)" label="ว่าง" />]}
            table={<UtilizationTable data={c.utilization} />}
          >
            <UtilizationBars data={c.utilization} />
          </ChartCard>
          <ChartCard stale={cLoading} title="FTE ตามทีมที่ยืมคน" subtitle="Active ณ As of Date · Top 10" table={<RankTable data={c.byTeam} head="ทีม" />}>
            <RankBars data={c.byTeam} />
          </ChartCard>
          <ChartCard stale={cLoading} title="FTE ตาม Project" subtitle="Active ณ As of Date · Top 10" table={<RankTable data={c.byProject} head="Project" />}>
            <RankBars data={c.byProject} />
          </ChartCard>
          <ChartCard className="wide" stale={cLoading} title="งานที่จะจบภายใน 30 วัน" subtitle="คนที่กำลังจะว่าง เรียงตามวันที่จบ">
            <DataTable
              rows={c.endingSoon}
              cols={[
                { head: 'วันที่จบ', cell: (r) => r.endDate },
                { head: 'อีก (วัน)', cell: (r) => r.daysLeft, align: 'right' },
                { head: 'Resource', cell: (r) => `${r.resourceId} · ${r.resourceName}` },
                { head: 'Project', cell: (r) => r.project },
                { head: 'Requester', cell: (r) => r.team },
                { head: '%', cell: (r) => pct(r.pct), align: 'right' },
              ]}
            />
          </ChartCard>
        </div>
      )}
      <h3>Capacity by Role</h3>
      <DataTable
        rows={d.byRole}
        cols={[
          { head: 'Role', cell: (r) => r.role },
          { head: 'Headcount', cell: (r) => r.headcount, align: 'right' },
          { head: 'Allocated FTE', cell: (r) => r.allocatedFte.toFixed(1), align: 'right' },
          { head: 'Available FTE', cell: (r) => r.availableFte.toFixed(1), align: 'right' },
          { head: 'Available People', cell: (r) => r.availablePeople, align: 'right' },
        ]}
      />
      <h3>Available / Partial Capacity</h3>
      <DataTable
        rows={d.availableList}
        cols={[
          { head: 'Resource ID', cell: (r) => r.id },
          { head: 'ชื่อ', cell: (r) => r.name },
          { head: 'Role', cell: (r) => r.role },
          { head: 'Position', cell: (r) => r.position },
          { head: 'Allocated', cell: (r) => <><Bar v={r.utilization} /> {pct(r.utilization)}</> },
          { head: 'Available', cell: (r) => pct(r.available), align: 'right' },
          { head: 'สถานะ', cell: (r) => r.resourceStatus },
        ]}
      />
    </div>
  )
}

// ---------------- generic list page ----------------
function ListPage<R, I extends Record<string, any>>(props: {
  title: string
  load: (q: string, offset: number, limit: number, filters: Filters) => Promise<{ rows: R[]; total: number }>
  /** ตัวกรองละเอียด (ไม่ระบุ = ไม่มีปุ่มตัวกรอง) */
  filterDefs?: FilterDef[] | (() => Promise<FilterDef[]>)
  cols: Column<R>[]
  /** ฟังก์ชันรับแถวที่กำลังแก้ไข (ถ้ามี) เพื่อให้ตัวเลือกขึ้นกับข้อมูลแถวนั้นได้ */
  fields?: Field[] | ((row?: R) => Promise<Field[]>)
  onFieldChange?: (key: string, value: string, current: Record<string, any>) => Record<string, any> | void
  toForm?: (r: R) => I
  blank?: () => I
  save?: (v: I, row?: R) => Promise<string[] | void>
  remove?: (r: R) => Promise<void>
  /** แทนที่ฟอร์มมาตรฐานด้วยหน้าต่างของตัวเอง (เช่น Demand ที่มีหลาย Role) */
  editor?: (ctx: { row?: R; close: () => void; changed: () => void }) => ReactNode
  deps?: unknown[]
}) {
  const [q, setQ] = useState('')
  const dq = useDebounced(q)
  const [offset, setOffset] = useState(0)
  const [size, setSize] = usePageSize()
  const [editing, setEditing] = useState<{ row?: R; init: I }>()
  const [filters, setFilters] = useState<Filters>({})
  const [showFilters, setShowFilters] = useState(false)
  const dfilters = useDebounced(filters, 250)
  const fkey = JSON.stringify(dfilters)
  const { data: defs } = useAsync(async () => (typeof props.filterDefs === 'function' ? props.filterDefs() : (props.filterDefs ?? [])), [])
  const { data, error, reload } = useAsync(() => props.load(dq, offset, size, dfilters), [dq, offset, size, fkey, ...(props.deps ?? [])])
  // ลบรายการสุดท้ายของหน้าสุดท้าย → ถอยกลับไปหน้าก่อนหน้า
  if (data && offset > 0 && offset >= data.total) setOffset(Math.max(0, (Math.ceil(data.total / size) - 1) * size))
  const { data: fields } = useAsync(async () => (typeof props.fields === 'function' ? props.fields(editing?.row) : (props.fields ?? [])), [editing === undefined])
  return (
    <div className="fill">
      <div className="toolbar">
        <Search value={q} onChange={(v) => (setQ(v), setOffset(0))} />
        {defs && defs.length > 0 && (
          <FilterPanel
            defs={defs}
            value={filters}
            onChange={(f) => (setFilters(f), setOffset(0))}
            open={showFilters}
            onToggle={() => setShowFilters((o) => !o)}
          />
        )}
        <span style={{ flex: 1 }} />
        <button className="primary" onClick={() => setEditing({ init: (props.blank?.() ?? {}) as I })}>
          + เพิ่ม
        </button>
      </div>
      {showFilters && defs && defs.length > 0 && <FilterFields defs={defs} value={filters} onChange={(f) => (setFilters(f), setOffset(0))} />}
      {error && <p className="error">{error}</p>}
      <DataTable fill rows={data?.rows ?? []} cols={props.cols} onRowClick={(row) => setEditing({ row, init: (props.toForm?.(row) ?? {}) as I })} />
      <Pager
        offset={offset}
        total={data?.total ?? 0}
        size={size}
        onChange={setOffset}
        onSize={(n) => (setSize(n), setOffset(0))}
      />
      {editing && props.editor?.({ row: editing.row, close: () => setEditing(undefined), changed: reload })}
      {editing && fields && !props.editor && (
        <EditDialog
          title={editing.row ? `แก้ไข ${props.title}` : `เพิ่ม ${props.title}`}
          fields={fields}
          onFieldChange={props.onFieldChange}
          initial={editing.init}
          onSave={async (v) => {
            const w = await props.save!(v, editing.row)
            reload()
            return w
          }}
          onDelete={editing.row ? async () => (await props.remove!(editing.row!), reload()) : undefined}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  )
}

// ---------------- Team Master ----------------
export function Teams() {
  return (
    <ListPage<Team, any>
      title="ทีม"
      load={async (q, o, l) => {
        const rows = (await api.listTeams()).filter((t) => `${t.name} ${t.note}`.toLowerCase().includes(q.toLowerCase()))
        return { rows: rows.slice(o, o + l), total: rows.length }
      }}
      cols={[
        { head: 'ชื่อทีม / Requester', cell: (t) => t.name },
        { head: 'หมายเหตุ', cell: (t) => t.note },
        { head: 'Allocation', cell: (t) => t.allocations, align: 'right' },
        { head: 'Demand', cell: (t) => t.demands, align: 'right' },
      ]}
      fields={[
        { key: 'name', label: 'ชื่อทีม', required: true },
        { key: 'note', label: 'หมายเหตุ (เช่น ผู้ดูแลทีม)' },
      ]}
      toForm={(t) => ({ name: t.name, note: t.note })}
      blank={() => ({ name: '', note: '' })}
      save={async (v, row) => void (await api.saveTeam(v, row?.name))}
      remove={(t) => api.deleteTeam(t.name)}
    />
  )
}

// ---------------- Resources ----------------
export function Resources() {
  const fields: Field[] = [
    { key: 'id', label: 'Resource ID', required: true },
    { key: 'name', label: 'ชื่อ-นามสกุล', required: true },
    { key: 'role', label: 'Role', type: 'select', options: ROLES, required: true },
    { key: 'position', label: 'Position' },
    { key: 'level', label: 'Level' },
    { key: 'skill', label: 'Skill หลัก' },
    { key: 'status', label: 'สถานะพนักงาน', type: 'select', options: EMP_STATUS, required: true },
    { key: 'startDate', label: 'วันที่เริ่มงาน', type: 'date' },
    { key: 'note', label: 'หมายเหตุ' },
  ]
  return (
    <ListPage<Resource, any>
      title="Resource"
      load={(q, o, l, filters) => api.listResources({ q, offset: o, limit: l, asOf: today(), filters })}
      filterDefs={[
        { key: 'role', label: 'Role', type: 'select', options: ROLES },
        { key: 'resourceStatus', label: 'สถานะ Resource', type: 'select', options: ['Available', 'Fully Allocated', 'Unassigned', 'Inactive'] },
        { key: 'minAvailable', label: 'ว่างอย่างน้อย (%)', type: 'number', placeholder: 'เช่น 50' },
        { key: 'status', label: 'สถานะพนักงาน', type: 'select', options: EMP_STATUS },
        { key: 'skill', label: 'Skill มีคำว่า' },
      ]}
      cols={[
        { head: 'ID', cell: (r) => r.id },
        { head: 'ชื่อ', cell: (r) => r.name },
        { head: 'Role', cell: (r) => r.role },
        { head: 'Position', cell: (r) => r.position },
        { head: 'Skill', cell: (r) => r.skill },
        { head: 'พนักงาน', cell: (r) => r.status },
        { head: 'Utilization', cell: (r) => <><Bar v={r.utilization} /> {pct(r.utilization)}</> },
        { head: 'Available', cell: (r) => pct(r.available), align: 'right' },
        { head: 'สถานะ', cell: (r) => r.resourceStatus },
      ]}
      fields={fields.map((f, i) => (i === 0 ? f : f))}
      toForm={(r) => ({ ...r })}
      blank={() => ({ id: '', name: '', role: 'Dev', position: '', level: '', skill: '', status: 'Active', startDate: null, note: '' })}
      save={async (v) => void (await api.saveResource(v))}
      remove={(r) => api.deleteResource(r.id)}
    />
  )
}

// ---------------- Allocations ----------------
export function Allocations() {
  const lineIndex = useRef(new Map<string, { d: Demand; l: DemandLine }>())
  return (
    <ListPage<Allocation, any>
      title="Allocation"
      load={(q, o, l, filters) => api.listAllocations({ q, offset: o, limit: l, filters })}
      filterDefs={async () => {
        const [teams, res] = await Promise.all([api.teams(), api.listResources({ limit: 100000 })])
        return [
          { key: 'resourceId', label: 'Resource', type: 'select', options: res.rows.map((r) => r.id) },
          { key: 'role', label: 'Role', type: 'select', options: ROLES },
          { key: 'team', label: 'ทีมที่ยืมคน', type: 'select', options: teams },
          { key: 'status', label: 'สถานะ', type: 'select', options: ALLOC_STATUS },
          { key: 'project', label: 'Project มีคำว่า' },
          { key: 'task', label: 'งานที่รับผิดชอบ มีคำว่า' },
          { key: 'pctMin', label: 'Allocation % ตั้งแต่', type: 'number' },
          { key: 'pctMax', label: 'Allocation % ไม่เกิน', type: 'number' },
          { key: 'from', label: 'ช่วงเวลาคาบเกี่ยว: ตั้งแต่', type: 'date' },
          { key: 'to', label: 'ช่วงเวลาคาบเกี่ยว: ถึง', type: 'date' },
        ] as FilterDef[]
      }}
      cols={[
        { head: 'ID', cell: (r) => r.code },
        { head: 'จาก Demand', cell: (r) => r.demandCode ?? '' },
        { head: 'Resource', cell: (r) => `${r.resourceId} · ${r.resourceName}` },
        { head: 'Project', cell: (r) => r.project },
        { head: 'Requester', cell: (r) => r.team },
        { head: 'งาน', cell: (r) => r.task },
        { head: '%', cell: (r) => pct(r.pct), align: 'right' },
        { head: 'Start', cell: (r) => r.startDate },
        { head: 'End', cell: (r) => r.endDate },
        { head: 'สถานะ', cell: (r) => r.status },
      ]}
      fields={async (row) => {
        const [teams, res, dm] = await Promise.all([api.teams(), api.listResources({ limit: 100000 }), api.listDemands({ limit: 100000 })])
        // Demand ที่ยังเปิดอยู่ + Demand ที่ allocation นี้ผูกอยู่ (ถึงจะปิดแล้วก็ต้องแสดงให้เห็น)
        let demands = dm.rows.filter((d) => ['New', 'Reviewing', 'Partially Filled'].includes(d.status))
        if (row?.demandId && !demands.some((d) => d.id === row.demandId)) demands = [...demands, await api.getDemand(row.demandId)]
        lineIndex.current = new Map()
        const demandOptions: { value: string; label: string }[] = []
        for (const d of demands)
          for (const l of d.lines) {
            lineIndex.current.set(String(l.id), { d, l })
            if (l.assigned >= l.headcount && l.id !== row?.demandLineId) continue // Role ที่ครบแล้วไม่ต้องเสนอ
            demandOptions.push({
              value: String(l.id),
              label: `${d.code} · ${d.project} — ${l.role} ×${l.headcount}${l.levelSkill ? ` (${l.levelSkill})` : ''} · assign ${l.assigned}/${l.headcount}`,
            })
          }
        return [
          { key: 'demandLineId', label: 'จาก Demand (เลือกแล้วเติม Project / ทีม / วันที่ให้)', type: 'select', options: demandOptions, emptyLabel: '— ไม่ผูกกับ Demand —', wide: true },
          { key: 'resourceId', label: 'Resource', type: 'select', options: res.rows.map((r) => ({ value: r.id, label: `${r.id} · ${r.name} (${r.role})` })), required: true },
          { key: 'project', label: 'Project / Squad', required: true },
          { key: 'team', label: 'ทีมที่ยืมคน', type: 'select', options: teams },
          { key: 'task', label: 'งานที่รับผิดชอบ' },
          { key: 'pct', label: 'Allocation %', type: 'pct', required: true },
          { key: 'startDate', label: 'Start Date', type: 'date', required: true },
          { key: 'endDate', label: 'End Date', type: 'date', required: true },
          { key: 'status', label: 'สถานะ', type: 'select', options: ALLOC_STATUS, required: true },
          { key: 'note', label: 'หมายเหตุ / Deliverable' },
        ] as Field[]
      }}
      onFieldChange={(key, value, cur) => {
        if (key !== 'demandLineId' || !value) return
        const hit = lineIndex.current.get(value)
        if (!hit) return
        const { d, l } = hit
        // เลือก Demand/Role → เติมข้อมูลจาก Demand (วันที่เติมเฉพาะที่ Demand ระบุไว้)
        return { project: d.project, team: d.team, task: cur.task || l.levelSkill, startDate: d.startDate || cur.startDate, endDate: d.endDate || cur.endDate }
      }}
      toForm={(r) => ({ ...r, demandLineId: r.demandLineId ? String(r.demandLineId) : '' })}
      blank={() => ({ demandLineId: '', resourceId: '', project: '', team: '', task: '', pct: 0.5, startDate: today(), endDate: today(), status: 'Active', note: '' })}
      save={async (v, row) => (await api.saveAllocation({ ...v, demandLineId: v.demandLineId ? Number(v.demandLineId) : null }, row?.id)).warnings}
      remove={(r) => api.deleteAllocation(r.id)}
    />
  )
}

// ---------------- Demand ----------------
export function Demands() {
  return (
    <ListPage<Demand, any>
      title="Demand"
      load={(q, o, l, filters) => api.listDemands({ q, offset: o, limit: l, filters })}
      filterDefs={async () => {
        const teams = await api.teams()
        return [
          { key: 'team', label: 'Requester / ทีม', type: 'select', options: teams },
          { key: 'role', label: 'Role', type: 'select', options: ROLES },
          { key: 'priority', label: 'Priority', type: 'select', options: PRIORITIES },
          { key: 'status', label: 'สถานะ', type: 'select', options: DEMAND_STATUS },
          { key: 'project', label: 'Project มีคำว่า' },
          { key: 'requestedFrom', label: 'วันที่ขอ: ตั้งแต่', type: 'date' },
          { key: 'requestedTo', label: 'วันที่ขอ: ถึง', type: 'date' },
          { key: 'from', label: 'ช่วงที่ต้องการ: ตั้งแต่', type: 'date' },
          { key: 'to', label: 'ช่วงที่ต้องการ: ถึง', type: 'date' },
        ] as FilterDef[]
      }}
      cols={[
        { head: 'ID', cell: (r) => r.code },
        { head: 'วันที่ขอ', cell: (r) => r.requestedOn },
        { head: 'Requester', cell: (r) => r.team },
        { head: 'Project', cell: (r) => r.project },
        {
          head: 'Role ที่ต้องการ',
          cell: (r) => r.lines.map((l) => `${l.role} ×${l.headcount}${l.levelSkill ? ` (${l.levelSkill})` : ''}`).join(' · '),
        },
        {
          head: 'Assign แล้ว',
          cell: (r) => {
            const head = r.lines.reduce((s, l) => s + l.headcount, 0)
            const done = r.lines.reduce((s, l) => s + Math.min(l.assigned, l.headcount), 0)
            return (
              <>
                <Bar v={head ? done / head : 0} /> {done}/{head}
              </>
            )
          },
        },
        { head: 'ช่วงเวลา', cell: (r) => [r.startDate, r.endDate].filter(Boolean).join(' → ') },
        { head: 'Priority', cell: (r) => r.priority },
        { head: 'สถานะ', cell: (r) => r.status },
      ]}
      editor={({ row, close, changed }) => <DemandDialog demand={row} onClose={close} onChanged={changed} />}
    />
  )
}
