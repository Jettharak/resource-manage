import type { Db } from './db.js'
import {
  AllocationInput,
  AssignInput,
  DemandInput,
  ResourceInput,
  TeamInput,
  type Team,
  ROLES,
  type Allocation,
  type ChartOptions,
  type DashboardCharts,
  type DashboardData,
  type Demand,
  type DemandLine,
  type ListQuery,
  type Page,
  type PlanningApi,
  type Resource,
  type ResourceStatus,
} from './types.js'

type Row = Record<string, any>

export const todayIso = () => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)
/** เก็บ top N แล้วรวมที่เหลือเป็น "อื่นๆ" */
function topN<T extends { name: string; fte: number }>(rows: T[], n: number): { name: string; fte: number }[] {
  const head = rows.slice(0, n).map((r) => ({ name: r.name, fte: round(r.fte) }))
  const rest = rows.slice(n)
  return rest.length ? [...head, { name: `อื่นๆ (${rest.length})`, fte: round(rest.reduce((s, r) => s + r.fte, 0)) }] : head
}
const round = (n: number) => Math.round(n * 10000) / 10000
const code = (prefix: string, id: number) => `${prefix}${String(id).padStart(3, '0')}`
const like = (q?: string) => `%${(q ?? '').trim().replace(/[%_\\]/g, '\\$&')}%`

type Rule = (v: string, k: string) => [string, Row?]
const eq = (col: string): Rule => (v, k) => [`${col} = :${k}`, { [k]: v }]
const has = (col: string): Rule => (v, k) => [`${col} LIKE :${k} ESCAPE '\\'`, { [k]: like(v) }]
const cmp = (col: string, op: '>=' | '<=', scale = 1): Rule => (v, k) => [`${col} ${op} :${k}`, { [k]: Number(v) / scale }]

/** แปลง filters เป็น " AND ..." โดยรับเฉพาะ key ที่อยู่ใน rules (whitelist) ค่าไปทาง bind parameter เสมอ */
function applyFilters(f: Record<string, string> | undefined, rules: Record<string, Rule>) {
  const parts: string[] = []
  const params: Row = {}
  for (const [key, raw] of Object.entries(f ?? {})) {
    const v = (raw ?? '').trim()
    const rule = rules[key]
    if (!v || !rule) continue
    const [sql, p] = rule(v, `f_${key}`)
    parts.push(sql)
    Object.assign(params, p)
  }
  return { sql: parts.map((p) => ` AND (${p})`).join(''), params }
}

const RESOURCE_RULES: Record<string, Rule> = {
  role: eq('t.role'),
  level: eq('t.level'),
  status: eq('t.status'),
  skill: has('t.skill'),
  resourceStatus: (v) => [
    {
      Inactive: "t.status <> 'Active'",
      Unassigned: "t.status = 'Active' AND t.util <= 0.0001",
      'Fully Allocated': "t.status = 'Active' AND t.util > 0.0001 AND 1 - t.util <= 0.0001",
      Available: "t.status = 'Active' AND t.util > 0.0001 AND 1 - t.util > 0.0001",
    }[v] ?? '1 = 0',
  ],
  minAvailable: (v, k) => [`t.status = 'Active' AND 1 - t.util >= :${k}`, { [k]: Number(v) / 100 - 1e-9 }],
}
const ALLOC_RULES: Record<string, Rule> = {
  resourceId: eq('a.resource_id'),
  role: eq('r.role'),
  team: eq('a.team'),
  status: eq('a.status'),
  project: has('a.project'),
  task: has('a.task'),
  pctMin: cmp('a.pct', '>=', 100),
  pctMax: cmp('a.pct', '<=', 100),
  from: (v, k) => [`a.end_date >= :${k}`, { [k]: v }], // คาบเกี่ยวช่วง from..to
  to: (v, k) => [`a.start_date <= :${k}`, { [k]: v }],
  demand: (v, k) => [`dl.demand_id = :${k}`, { [k]: Number(v) }],
}
const DEMAND_RULES: Record<string, Rule> = {
  team: eq('team'),
  role: (v, k) => [`EXISTS (SELECT 1 FROM demand_lines l WHERE l.demand_id = demands.id AND l.role = :${k})`, { [k]: v }],
  priority: eq('priority'),
  status: eq('status'),
  project: has('project'),
  requestedFrom: (v, k) => [`requested_on >= :${k}`, { [k]: v }],
  requestedTo: (v, k) => [`requested_on <= :${k}`, { [k]: v }],
  from: (v, k) => [`(end_date IS NULL OR end_date >= :${k})`, { [k]: v }], // วันที่ว่าง = ยังไม่กำหนด ถือว่าเปิดอยู่
  to: (v, k) => [`(start_date IS NULL OR start_date <= :${k})`, { [k]: v }],
}

/** สถานะ Resource ตาม Available % (Excel เดิม label สลับกัน ดู README) */
export function resourceStatus(active: boolean, utilization: number): ResourceStatus {
  if (!active) return 'Inactive'
  if (utilization <= 0.0001) return 'Unassigned' // ไม่มีงานเลย
  if (1 - utilization <= 0.0001) return 'Fully Allocated'
  return 'Available' // ว่างบางส่วน
}

const UTIL_SQL = `
  COALESCE((SELECT SUM(a.pct) FROM allocations a
            WHERE a.resource_id = r.id AND a.status = 'Active'
              AND a.start_date <= :asOf AND a.end_date >= :asOf), 0)`

const toResource = (r: Row): Resource => {
  const utilization = round(r.util)
  const active = r.status === 'Active'
  return {
    id: r.id, name: r.name, role: r.role, position: r.position, level: r.level, skill: r.skill,
    status: r.status, startDate: r.start_date, note: r.note,
    utilization,
    available: active ? round(Math.max(0, 1 - utilization)) : 0,
    resourceStatus: resourceStatus(active, utilization),
  }
}

export class Repo implements Omit<PlanningApi, 'importXlsx' | 'exportXlsx'> {
  constructor(readonly db: Db) {}

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  runInTransaction<T>(fn: () => T): T {
    return this.tx(fn)
  }

  // ---------- teams ----------
  async teams() {
    return (this.db.prepare('SELECT name FROM teams ORDER BY rowid').all() as Row[]).map((r) => r.name as string)
  }
  async listTeams(): Promise<Team[]> {
    return (
      this.db
        .prepare(`SELECT t.name, t.note,
                    (SELECT COUNT(*) FROM allocations a WHERE a.team = t.name) AS allocations,
                    (SELECT COUNT(*) FROM demands d WHERE d.team = t.name) AS demands
                  FROM teams t ORDER BY t.rowid`)
        .all() as Row[]
    ).map((r) => ({ name: r.name, note: r.note, allocations: r.allocations, demands: r.demands }))
  }
  async saveTeam(input: TeamInput, oldName?: string) {
    const v = TeamInput.parse(input)
    const exists = (n: string) => !!this.db.prepare('SELECT 1 FROM teams WHERE name=?').get(n)
    this.tx(() => {
      if (!oldName) {
        if (exists(v.name)) throw new Error(`มีทีม "${v.name}" อยู่แล้ว`)
        this.db.prepare('INSERT INTO teams(name, note) VALUES (?, ?)').run(v.name, v.note)
        return
      }
      if (v.name !== oldName) {
        if (exists(v.name)) throw new Error(`มีทีม "${v.name}" อยู่แล้ว`)
        this.db.prepare('UPDATE allocations SET team=? WHERE team=?').run(v.name, oldName)
        this.db.prepare('UPDATE demands SET team=? WHERE team=?').run(v.name, oldName)
      }
      this.db.prepare('UPDATE teams SET name=?, note=? WHERE name=?').run(v.name, v.note, oldName)
    })
  }
  async deleteTeam(name: string) {
    const u = (await this.listTeams()).find((t) => t.name === name)
    if (u && (u.allocations || u.demands))
      throw new Error(`ลบไม่ได้: "${name}" ถูกใช้ใน Allocation ${u.allocations} และ Demand ${u.demands} รายการ`)
    this.db.prepare('DELETE FROM teams WHERE name=?').run(name)
  }

  // ---------- resources ----------
  private resourceBase = `(SELECT r.*, ${UTIL_SQL} AS util FROM resources r)`
  private resourceRows(asOf: string, where = '', params: Row = {}, tail = ''): Resource[] {
    const sql = `SELECT * FROM ${this.resourceBase} t ${where} ORDER BY t.id ${tail}`
    return (this.db.prepare(sql).all({ asOf, ...params }) as Row[]).map(toResource)
  }

  async listResources(q: ListQuery = {}): Promise<Page<Resource>> {
    const asOf = q.asOf ?? todayIso()
    const f = applyFilters(q.filters, RESOURCE_RULES)
    const where = `WHERE (t.id LIKE :q ESCAPE '\\' OR t.name LIKE :q ESCAPE '\\' OR t.skill LIKE :q ESCAPE '\\' OR t.role LIKE :q ESCAPE '\\' OR t.position LIKE :q ESCAPE '\\')${f.sql}`
    const params = { q: like(q.q), ...f.params }
    const total = (this.db.prepare(`SELECT COUNT(*) c FROM ${this.resourceBase} t ${where}`).get({ asOf, ...params }) as Row).c
    const rows = this.resourceRows(asOf, where, params, `LIMIT ${Number(q.limit ?? 100) | 0} OFFSET ${Number(q.offset ?? 0) | 0}`)
    return { rows, total }
  }
  async saveResource(input: ResourceInput) {
    const v = ResourceInput.parse(input)
    this.db
      .prepare(
        `INSERT INTO resources(id,name,role,position,level,skill,status,start_date,note)
         VALUES (:id,:name,:role,:position,:level,:skill,:status,:startDate,:note)
         ON CONFLICT(id) DO UPDATE SET name=:name, role=:role, position=:position, level=:level,
           skill=:skill, status=:status, start_date=:startDate, note=:note`,
      )
      .run({ ...v, startDate: v.startDate ?? null })
  }
  async deleteResource(id: string) {
    const n = (this.db.prepare('SELECT COUNT(*) c FROM allocations WHERE resource_id=?').get(id) as Row).c
    if (n > 0) throw new Error(`ลบไม่ได้: ${id} มี Allocation ${n} รายการ (เปลี่ยนสถานะเป็น Inactive แทน)`)
    this.db.prepare('DELETE FROM resources WHERE id=?').run(id)
  }

  // ---------- allocations ----------
  async listAllocations(q: ListQuery = {}): Promise<Page<Allocation>> {
    const f = applyFilters(q.filters, ALLOC_RULES)
    const where = `WHERE (a.resource_id LIKE :q ESCAPE '\\' OR r.name LIKE :q ESCAPE '\\' OR a.project LIKE :q ESCAPE '\\'
                      OR a.team LIKE :q ESCAPE '\\' OR a.task LIKE :q ESCAPE '\\')${f.sql}`
    const from = `FROM allocations a JOIN resources r ON r.id = a.resource_id LEFT JOIN demand_lines dl ON dl.id = a.demand_line_id ${where}`
    const total = (this.db.prepare(`SELECT COUNT(*) c ${from}`).get({ q: like(q.q), ...f.params }) as Row).c
    const rows = (
      this.db
        .prepare(`SELECT a.*, r.name AS resource_name, r.role, dl.demand_id AS demand_id ${from} ORDER BY a.id DESC LIMIT :limit OFFSET :offset`)
        .all({ q: like(q.q), ...f.params, limit: Number(q.limit ?? 100) | 0, offset: Number(q.offset ?? 0) | 0 }) as Row[]
    ).map((r) => ({
      id: r.id, code: code('AL', r.id), resourceId: r.resource_id, resourceName: r.resource_name, role: r.role,
      project: r.project, team: r.team, task: r.task, pct: r.pct, startDate: r.start_date, endDate: r.end_date,
      status: r.status, note: r.note,
      demandId: r.demand_id ?? null, demandCode: r.demand_id ? code('REQ', r.demand_id) : null, demandLineId: r.demand_line_id ?? null,
    }))
    return { rows, total }
  }

  /** คืนข้อความเตือนถ้าช่วงเวลานี้ทำให้รวมเกิน 100% (นับเฉพาะ Active เหมือน Dashboard) */
  private overAllocationWarnings(v: AllocationInput, excludeId?: number): string[] {
    if (v.status !== 'Active') return []
    const others = this.db
      .prepare(
        `SELECT id, pct, start_date, end_date FROM allocations
         WHERE resource_id=:rid AND status='Active' AND id IS NOT :ex
           AND start_date <= :end AND end_date >= :start`,
      )
      .all({ rid: v.resourceId, ex: excludeId ?? null, start: v.startDate, end: v.endDate }) as Row[]
    const points = new Set<string>([v.startDate, ...others.map((o) => o.start_date).filter((d: string) => d > v.startDate)])
    let worst = 0
    let worstOn = v.startDate
    for (const p of points) {
      const sum = v.pct + others.filter((o) => o.start_date <= p && o.end_date >= p).reduce((s, o) => s + o.pct, 0)
      if (sum > worst) (worst = sum), (worstOn = p)
    }
    return worst > 1.0001 ? [`${v.resourceId} จะถูกจัดสรรรวม ${Math.round(worst * 100)}% (เกิน 100%) ณ ${worstOn}`] : []
  }

  /** ตรวจการผูก allocation กับ Role ของ Demand: ไม่พบ/ซ้ำคนเดิม → error; Role ไม่ตรง/เกินจำนวนที่ขอ → คำเตือน */
  private demandLinkWarnings(lineId: number, resourceId: string, excludeAllocId?: number): string[] {
    const line = this.db.prepare('SELECT role, headcount FROM demand_lines WHERE id=?').get(lineId) as Row | undefined
    if (!line) throw new Error('ไม่พบรายการ Role ใน Demand')
    const res = this.db.prepare('SELECT id, name, role FROM resources WHERE id=?').get(resourceId) as Row
    const others = `demand_line_id=:l AND status <> 'Cancelled' AND id IS NOT :ex`
    const ex = excludeAllocId ?? null
    if (this.db.prepare(`SELECT 1 FROM allocations WHERE ${others} AND resource_id=:r`).get({ l: lineId, ex, r: resourceId }))
      throw new Error(`${res.id} · ${res.name} ถูก assign ใน Role นี้แล้ว (ให้แก้ Allocation เดิมแทน)`)
    const warnings: string[] = []
    if (res.role !== line.role) warnings.push(`Role ของ ${res.id} คือ ${res.role} ไม่ตรงกับที่ขอ (${line.role})`)
    const n = (this.db.prepare(`SELECT COUNT(*) c FROM allocations WHERE ${others}`).get({ l: lineId, ex }) as Row).c
    if (n >= line.headcount) warnings.push(`Role ${line.role} ขอ ${line.headcount} คนและ assign ครบแล้ว การเพิ่มนี้ทำให้เกินจำนวนที่ขอ`)
    return warnings
  }

  private saveAllocationSync(input: AllocationInput, id?: number): { id: number; warnings: string[] } {
    const v = AllocationInput.parse(input)
    const res = this.db.prepare('SELECT 1 FROM resources WHERE id=?').get(v.resourceId)
    if (!res) throw new Error(`ไม่พบ Resource ID ${v.resourceId}`)
    const warnings = this.overAllocationWarnings(v, id)
    if (v.demandLineId && v.status !== 'Cancelled') warnings.unshift(...this.demandLinkWarnings(v.demandLineId, v.resourceId, id))
    const p = { rid: v.resourceId, project: v.project, team: v.team, task: v.task, pct: v.pct, s: v.startDate, e: v.endDate, st: v.status, note: v.note }
    if (id) {
      // demandLineId: ไม่ส่ง = คงการผูกเดิม, null = ยกเลิกการผูก, ตัวเลข = ผูกกับ Role นั้น
      this.db
        .prepare(`UPDATE allocations SET resource_id=:rid, project=:project, team=:team, task=:task, pct=:pct,
                  start_date=:s, end_date=:e, status=:st, note=:note,
                  demand_line_id = CASE WHEN :setLink = 1 THEN :line ELSE demand_line_id END WHERE id=:id`)
        .run({ ...p, id, setLink: v.demandLineId === undefined ? 0 : 1, line: v.demandLineId ?? null })
      return { id, warnings }
    }
    const r = this.db
      .prepare(`INSERT INTO allocations(resource_id,project,team,task,pct,start_date,end_date,status,note,demand_line_id)
                VALUES (:rid,:project,:team,:task,:pct,:s,:e,:st,:note,:line)`)
      .run({ ...p, line: v.demandLineId ?? null })
    return { id: Number(r.lastInsertRowid), warnings }
  }
  async saveAllocation(input: AllocationInput, id?: number) {
    return this.tx(() => {
      const before = id ? this.demandIdOfAllocation(id) : undefined // อาจเปลี่ยน/ยกเลิกการผูก → ทั้ง Demand เดิมและใหม่ต้องคำนวณสถานะใหม่
      const r = this.saveAllocationSync(input, id)
      for (const did of new Set([before, this.demandIdOfAllocation(r.id)])) if (did) this.refreshDemandStatus(did)
      return r
    })
  }
  async deleteAllocation(id: number) {
    this.tx(() => {
      const did = this.demandIdOfAllocation(id)
      this.db.prepare('DELETE FROM allocations WHERE id=?').run(id)
      if (did) this.refreshDemandStatus(did)
    })
  }

  // ---------- demands ----------
  /** รายการ Role ของ demand หลายใบ พร้อมจำนวนที่ assign แล้ว (นับ allocation ที่ผูกไว้ ยกเว้น Cancelled) */
  private linesFor(ids: number[]): Map<number, DemandLine[]> {
    const out = new Map<number, DemandLine[]>()
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500)
      const rows = this.db
        .prepare(
          `SELECT l.id, l.demand_id, l.role, l.headcount, l.level_skill,
                  (SELECT COUNT(*) FROM allocations a WHERE a.demand_line_id = l.id AND a.status <> 'Cancelled') AS assigned
           FROM demand_lines l WHERE l.demand_id IN (${chunk.map(() => '?').join(',')}) ORDER BY l.id`,
        )
        .all(...chunk) as Row[]
      for (const r of rows) {
        const list = out.get(r.demand_id) ?? out.set(r.demand_id, []).get(r.demand_id)!
        list.push({ id: r.id, role: r.role, headcount: r.headcount, levelSkill: r.level_skill, assigned: r.assigned })
      }
    }
    return out
  }
  private toDemand(r: Row, lines: DemandLine[]): Demand {
    return {
      id: r.id, code: code('REQ', r.id), requestedOn: r.requested_on, team: r.team, project: r.project,
      startDate: r.start_date, endDate: r.end_date, priority: r.priority, status: r.status, lines,
    }
  }
  private getDemandSync(id: number): Demand {
    const r = this.db.prepare('SELECT * FROM demands WHERE id=?').get(id) as Row | undefined
    if (!r) throw new Error('ไม่พบ Demand')
    return this.toDemand(r, this.linesFor([id]).get(id) ?? [])
  }
  async getDemand(id: number) {
    return this.getDemandSync(id)
  }

  async listDemands(q: ListQuery = {}): Promise<Page<Demand>> {
    const f = applyFilters(q.filters, DEMAND_RULES)
    const where = `WHERE (project LIKE :q ESCAPE '\\' OR team LIKE :q ESCAPE '\\' OR EXISTS (
        SELECT 1 FROM demand_lines l WHERE l.demand_id = demands.id AND (l.role LIKE :q ESCAPE '\\' OR l.level_skill LIKE :q ESCAPE '\\')))${f.sql}`
    const total = (this.db.prepare(`SELECT COUNT(*) c FROM demands ${where}`).get({ q: like(q.q), ...f.params }) as Row).c
    const heads = this.db
      .prepare(`SELECT * FROM demands ${where} ORDER BY id DESC LIMIT :limit OFFSET :offset`)
      .all({ q: like(q.q), ...f.params, limit: Number(q.limit ?? 100) | 0, offset: Number(q.offset ?? 0) | 0 }) as Row[]
    const lines = this.linesFor(heads.map((h) => h.id))
    return { rows: heads.map((h) => this.toDemand(h, lines.get(h.id) ?? [])), total }
  }

  /** สถานะ Demand ปรับอัตโนมัติตามจำนวนที่ assign (เฉพาะสถานะ New/Reviewing/Partially Filled/Filled; Rejected/Cancelled ไม่แตะ) */
  private refreshDemandStatus(demandId: number) {
    const cur = (this.db.prepare('SELECT status FROM demands WHERE id=?').get(demandId) as Row | undefined)?.status as string | undefined
    if (!cur || !['New', 'Reviewing', 'Partially Filled', 'Filled'].includes(cur)) return
    const lines = this.linesFor([demandId]).get(demandId) ?? []
    const head = lines.reduce((s, l) => s + l.headcount, 0)
    const filled = lines.reduce((s, l) => s + Math.min(l.assigned, l.headcount), 0)
    let next = cur
    if (head > 0 && filled >= head) next = 'Filled'
    else if (filled > 0) next = 'Partially Filled'
    else if (cur === 'Filled' || cur === 'Partially Filled') next = 'Reviewing'
    if (next !== cur) this.db.prepare('UPDATE demands SET status=? WHERE id=?').run(next, demandId)
  }
  private demandIdOfAllocation(allocId: number): number | undefined {
    return (
      this.db
        .prepare('SELECT l.demand_id AS d FROM allocations a JOIN demand_lines l ON l.id = a.demand_line_id WHERE a.id = ?')
        .get(allocId) as Row | undefined
    )?.d
  }

  async saveDemand(input: DemandInput, id?: number): Promise<Demand> {
    const v = DemandInput.parse(input)
    return this.tx(() => {
      const p = {
        req: v.requestedOn ?? null, team: v.team, project: v.project,
        s: v.startDate ?? null, e: v.endDate ?? null, pr: v.priority, st: v.status,
      }
      let did = id
      if (id) {
        const r = this.db
          .prepare(`UPDATE demands SET requested_on=:req, team=:team, project=:project, start_date=:s, end_date=:e,
                    priority=:pr, status=:st WHERE id=:id`)
          .run({ ...p, id })
        if (!r.changes) throw new Error('ไม่พบ Demand')
      } else {
        const r = this.db
          .prepare(`INSERT INTO demands(requested_on,team,project,start_date,end_date,priority,status)
                    VALUES (:req,:team,:project,:s,:e,:pr,:st)`)
          .run(p)
        did = Number(r.lastInsertRowid)
      }
      const existing = (this.db.prepare('SELECT id FROM demand_lines WHERE demand_id=?').all(did!) as Row[]).map((r) => r.id as number)
      const keep = new Set<number>()
      for (const l of v.lines) {
        if (l.id != null) {
          if (!existing.includes(l.id)) throw new Error('รายการ Role ไม่ได้อยู่ใน Demand นี้')
          this.db.prepare('UPDATE demand_lines SET role=?, headcount=?, level_skill=? WHERE id=?').run(l.role, l.headcount, l.levelSkill, l.id)
          keep.add(l.id)
        } else {
          this.db.prepare('INSERT INTO demand_lines(demand_id, role, headcount, level_skill) VALUES (?,?,?,?)').run(did!, l.role, l.headcount, l.levelSkill)
        }
      }
      for (const lid of existing.filter((x) => !keep.has(x))) {
        const n = (this.db.prepare("SELECT COUNT(*) c FROM allocations WHERE demand_line_id=? AND status <> 'Cancelled'").get(lid) as Row).c
        if (n > 0) throw new Error(`ลบ Role นี้ไม่ได้: มีการ assign แล้ว ${n} คน (ลบหรือยกเลิก Allocation ก่อน)`)
        this.db.prepare('DELETE FROM demand_lines WHERE id=?').run(lid)
      }
      // ปรับสถานะอัตโนมัติเฉพาะ demand ที่มีการ assign จริง (ไม่ทับสถานะที่กรอกเองของ demand เก่า)
      if ((this.linesFor([did!]).get(did!) ?? []).some((l) => l.assigned > 0)) this.refreshDemandStatus(did!)
      return this.getDemandSync(did!)
    })
  }
  async deleteDemand(id: number) {
    // allocation ที่สร้างจาก demand นี้ยังอยู่ (demand_line_id ถูกตั้งเป็น NULL)
    this.db.prepare('DELETE FROM demands WHERE id=?').run(id)
  }

  /** Assign คนเข้า Role หนึ่งของ Demand → สร้าง Allocation (Project/ทีม มาจาก Demand) และผูกไว้ */
  async assignDemand(lineId: number, input: AssignInput) {
    const v = AssignInput.parse(input)
    return this.tx(() => {
      const line = this.db
        .prepare(`SELECT l.id, l.level_skill, d.id AS demand_id, d.project, d.team
                  FROM demand_lines l JOIN demands d ON d.id = l.demand_id WHERE l.id = ?`)
        .get(lineId) as Row | undefined
      if (!line) throw new Error('ไม่พบรายการ Role ใน Demand')
      const res = this.db.prepare('SELECT id, name, status FROM resources WHERE id=?').get(v.resourceId) as Row | undefined
      if (!res) throw new Error(`ไม่พบ Resource ID ${v.resourceId}`)
      if (res.status !== 'Active') throw new Error(`${res.id} · ${res.name} เป็นพนักงานสถานะ ${res.status} จึง assign ไม่ได้`)
      const a = this.saveAllocationSync({
        resourceId: v.resourceId, project: line.project, team: line.team, task: v.task || line.level_skill,
        pct: v.pct, startDate: v.startDate, endDate: v.endDate, status: v.status, note: v.note, demandLineId: lineId,
      })
      this.refreshDemandStatus(line.demand_id)
      return { allocationId: a.id, warnings: a.warnings, demand: this.getDemandSync(line.demand_id) }
    })
  }

  // ---------- dashboard charts ----------
  async dashboardCharts(o: ChartOptions = {}): Promise<DashboardCharts> {
    const asOf = o.asOf ?? todayIso()
    const months = o.months ?? 6
    const statuses = o.includePlanned ? ['Active', 'Planned'] : ['Active']

    // --- Capacity forecast: รายสัปดาห์ต่อ Role (ว่าง = 1 − ผลรวม % ของ allocation ที่คาบเกี่ยววันนั้น, ไม่ต่ำกว่า 0)
    const people = this.db.prepare("SELECT id, role FROM resources WHERE status = 'Active'").all() as Row[]
    const allocs = this.db
      .prepare(`SELECT resource_id, pct, start_date, end_date FROM allocations
                WHERE status IN (${statuses.map(() => '?').join(',')}) AND end_date >= ?`)
      .all(...statuses, asOf) as Row[]
    const byRes = new Map<string, Row[]>()
    for (const a of allocs) (byRes.get(a.resource_id) ?? byRes.set(a.resource_id, []).get(a.resource_id)!).push(a)
    const n = Math.round((months * 52) / 12)
    const dates = Array.from({ length: n + 1 }, (_, i) => addDays(asOf, i * 7))
    const roleNames = [...new Set<string>([...ROLES, ...people.map((p) => p.role as string)])]
    const roles = roleNames.map((role) => ({ role, available: dates.map(() => 0) }))
    for (const p of people) {
      const mine = byRes.get(p.id) ?? []
      const target = roles.find((r) => r.role === p.role)!
      dates.forEach((d, i) => {
        let u = 0
        for (const a of mine) if (a.start_date <= d && a.end_date >= d) u += a.pct
        target.available[i] += Math.max(0, 1 - u)
      })
    }
    roles.forEach((r) => (r.available = r.available.map(round)))

    // --- ณ asOf (นับเฉพาะ Active เหมือน Dashboard)
    const now = this.resourceRows(asOf).filter((r) => r.status === 'Active')
    const open = this.db
      .prepare(`SELECT l.role, SUM(MAX(0, l.headcount - COALESCE(a.n, 0))) AS n
                FROM demand_lines l JOIN demands d ON d.id = l.demand_id
                LEFT JOIN (SELECT demand_line_id, COUNT(*) AS n FROM allocations
                           WHERE demand_line_id IS NOT NULL AND status <> 'Cancelled' GROUP BY demand_line_id) a ON a.demand_line_id = l.id
                WHERE d.status IN ('New','Reviewing','Partially Filled') GROUP BY l.role`)
      .all() as Row[]
    const demandVsCapacity = roleNames.map((role) => ({
      role,
      requested: Number(open.find((d) => d.role === role)?.n ?? 0),
      available: round(now.filter((r) => r.role === role).reduce((s, r) => s + r.available, 0)),
    }))

    const fteBy = (col: string, fallback: string) =>
      this.db
        // ใช้ alias `grp` เพราะ `name` ชนกับ resources.name ทำให้ GROUP BY ไปรวมเป็นรายคน
        .prepare(`SELECT CASE WHEN a.${col} = '' THEN :fb ELSE a.${col} END AS grp, SUM(a.pct) AS fte
                  FROM allocations a JOIN resources r ON r.id = a.resource_id
                  WHERE a.status = 'Active' AND r.status = 'Active' AND a.start_date <= :d AND a.end_date >= :d
                  GROUP BY grp ORDER BY fte DESC, grp`)
        .all({ fb: fallback, d: asOf })
        .map((r: any) => ({ name: r.grp as string, fte: r.fte as number }))

    const endingSoon = (
      this.db
        .prepare(`SELECT a.resource_id, r.name AS rname, a.project, a.team, a.pct, a.end_date
                  FROM allocations a JOIN resources r ON r.id = a.resource_id
                  WHERE a.status = 'Active' AND r.status = 'Active' AND a.start_date <= :d AND a.end_date >= :d AND a.end_date <= :lim
                  ORDER BY a.end_date, a.resource_id LIMIT 20`)
        .all({ d: asOf, lim: addDays(asOf, 30) }) as Row[]
    ).map((r) => ({
      resourceId: r.resource_id, resourceName: r.rname, project: r.project, team: r.team, pct: r.pct,
      endDate: r.end_date, daysLeft: dayDiff(asOf, r.end_date),
    }))

    return {
      asOf,
      forecast: { dates, roles },
      demandVsCapacity,
      utilization: now
        .map((r) => ({ id: r.id, name: r.name, role: r.role, utilization: r.utilization }))
        .sort((a, b) => b.utilization - a.utilization || a.id.localeCompare(b.id)),
      byTeam: topN(fteBy('team', '(ไม่ระบุทีม)'), 10),
      byProject: topN(fteBy('project', '(ไม่ระบุ)'), 10),
      endingSoon,
    }
  }

  // ---------- dashboard ----------
  async dashboard(asOf = todayIso()): Promise<DashboardData> {
    const all = this.resourceRows(asOf)
    const active = all.filter((r) => r.status === 'Active')
    const roles = [...new Set(['Dev', 'SA', 'BA', ...active.map((r) => r.role)])]
    return {
      asOf,
      activeResources: active.length,
      fullyAllocated: active.filter((r) => r.resourceStatus === 'Fully Allocated').length,
      withCapacity: active.filter((r) => r.available > 0).length,
      availableFte: round(active.reduce((s, r) => s + r.available, 0)),
      byRole: roles.map((role) => {
        const rs = active.filter((r) => r.role === role)
        return {
          role,
          headcount: rs.length,
          allocatedFte: round(rs.reduce((s, r) => s + r.utilization, 0)),
          availableFte: round(rs.reduce((s, r) => s + r.available, 0)),
          availablePeople: rs.filter((r) => r.available > 0).length,
        }
      }),
      availableList: active.filter((r) => r.available > 0),
    }
  }
}
