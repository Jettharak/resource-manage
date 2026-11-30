import ExcelJS from 'exceljs'
import { Repo, todayIso } from './repo.js'
import { AllocationInput, DemandInput, ResourceInput, type ImportSummary } from './types.js'

const FIRST_ROW = 5 // ไฟล์ Excel ต้นฉบับ: แถว 1-3 เป็นหัวเรื่อง, แถว 4 เป็น header
const EXPORT_FIRST_ROW = 2 // ไฟล์ที่แอป export เอง: แถว 1 เป็น header

function raw(v: ExcelJS.CellValue): unknown {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return raw(v.result as ExcelJS.CellValue) // สูตร → ใช้ค่าที่คำนวณแล้ว
    if ('richText' in v) return v.richText.map((t) => t.text).join('')
    if ('text' in v) return v.text
    return undefined
  }
  return v
}
const str = (v: ExcelJS.CellValue) => {
  const r = raw(v)
  return r == null ? '' : r instanceof Date ? iso(r) : String(r).trim()
}
const num = (v: ExcelJS.CellValue) => {
  const r = raw(v)
  return r == null || r === '' ? undefined : Number(r)
}
const iso = (d: Date) => d.toISOString().slice(0, 10)
const date = (v: ExcelJS.CellValue) => {
  const r = raw(v)
  if (r instanceof Date) return iso(r)
  if (typeof r === 'string' && /^\d{4}-\d{2}-\d{2}/.test(r)) return r.slice(0, 10)
  return null
}

function rows(ws: ExcelJS.Worksheet | undefined, keyCol: number, firstRow = FIRST_ROW) {
  const out: ExcelJS.Row[] = []
  if (!ws) return out
  for (let i = firstRow; i <= ws.rowCount; i++) {
    const row = ws.getRow(i)
    if (str(row.getCell(keyCol).value)) out.push(row)
  }
  return out
}

function fail(sheet: string, row: ExcelJS.Row, e: unknown): never {
  const msg = e instanceof Error && 'issues' in e ? JSON.stringify((e as any).issues.map((i: any) => `${i.path.join('.')}: ${i.message}`)) : String(e)
  throw new Error(`${sheet} แถว ${row.number}: ${msg}`)
}

/** นำเข้าไฟล์ Resource_Planning_v*.xlsx แทนที่ข้อมูลทั้งหมด */
export async function importXlsx(repo: Repo, data: Uint8Array): Promise<ImportSummary> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(data as any)
  const sheet = (n: string) => wb.getWorksheet(n)
  const db = repo.db

  // รองรับ 2 รูปแบบ: Excel ต้นฉบับ (ชีต 'Resource Master') และไฟล์ที่แอป export (ชีต 'Resources')
  const fromExport = !sheet('Resource Master') && !!sheet('Resources')
  const first = fromExport ? EXPORT_FIRST_ROW : FIRST_ROW
  const resSheet = fromExport ? sheet('Resources') : sheet('Resource Master')
  const noteCol = fromExport ? 11 : 12

  const teams = rows(sheet('Team Master'), 1, first).map((r) => ({ name: str(r.getCell(1).value), note: str(r.getCell(2).value) }))
  const resources = rows(resSheet, 1, first).map((r) => {
    try {
      return ResourceInput.parse({
        id: str(r.getCell(1).value), name: str(r.getCell(2).value), role: str(r.getCell(3).value),
        position: str(r.getCell(4).value), level: str(r.getCell(5).value), skill: str(r.getCell(6).value),
        status: str(r.getCell(7).value) || 'Active', startDate: fromExport ? null : date(r.getCell(8).value), note: str(r.getCell(noteCol).value),
      })
    } catch (e) { fail('Resource Master', r, e) }
  })
  const allocs = rows(sheet('Allocation'), 2, first).map((r) => {
    try {
      return AllocationInput.parse({
        resourceId: str(r.getCell(2).value), project: str(r.getCell(5).value), team: str(r.getCell(6).value),
        task: str(r.getCell(7).value), pct: num(r.getCell(8).value), startDate: date(r.getCell(9).value),
        endDate: date(r.getCell(10).value), status: str(r.getCell(11).value) || 'Active', note: str(r.getCell(12).value),
      })
    } catch (e) { fail('Allocation', r, e) }
  })
  const demands = rows(sheet('Demand'), 1, first).map((r) => {
    try {
      return DemandInput.parse({
        requestedOn: date(r.getCell(2).value), team: str(r.getCell(3).value), project: str(r.getCell(4).value),
        // Excel เดิม 1 แถว = 1 Role
        lines: [{ role: str(r.getCell(5).value), headcount: num(r.getCell(6).value) ?? 1, levelSkill: str(r.getCell(7).value) }],
        startDate: date(r.getCell(8).value), endDate: date(r.getCell(9).value),
        priority: str(r.getCell(10).value) || 'Medium', status: str(r.getCell(11).value) || 'New',
      })
    } catch (e) { fail('Demand', r, e) }
  })

  const known = new Set(resources.map((r) => r.id))
  for (const a of allocs) if (!known.has(a.resourceId)) throw new Error(`Allocation อ้างอิง Resource ID ที่ไม่มีใน Resource Master: ${a.resourceId}`)

  repo.runInTransaction(() => {
    db.exec('DELETE FROM allocations; DELETE FROM demand_lines; DELETE FROM demands; DELETE FROM resources; DELETE FROM teams;')
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('allocations','demands','demand_lines')")
    const allTeams = new Map(teams.map((t) => [t.name, t.note]))
    for (const n of [...allocs.map((a) => a.team), ...demands.map((d) => d.team)]) if (n && !allTeams.has(n)) allTeams.set(n, '')
    for (const [name, note] of allTeams) db.prepare('INSERT INTO teams(name, note) VALUES (?, ?)').run(name, note)
    for (const r of resources)
      db.prepare('INSERT INTO resources(id,name,role,position,level,skill,status,start_date,note) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(r.id, r.name, r.role, r.position, r.level, r.skill, r.status, r.startDate ?? null, r.note)
    for (const a of allocs)
      db.prepare('INSERT INTO allocations(resource_id,project,team,task,pct,start_date,end_date,status,note) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(a.resourceId, a.project, a.team, a.task, a.pct, a.startDate, a.endDate, a.status, a.note)
    for (const d of demands) {
      const r = db
        .prepare('INSERT INTO demands(requested_on,team,project,start_date,end_date,priority,status) VALUES (?,?,?,?,?,?,?)')
        .run(d.requestedOn ?? null, d.team, d.project, d.startDate ?? null, d.endDate ?? null, d.priority, d.status)
      for (const l of d.lines)
        db.prepare('INSERT INTO demand_lines(demand_id, role, headcount, level_skill) VALUES (?,?,?,?)').run(Number(r.lastInsertRowid), l.role, l.headcount, l.levelSkill)
    }
  })
  return { teams: (await repo.teams()).length, resources: resources.length, allocations: allocs.length, demands: demands.length }
}

/** ส่งออกเป็น Excel (ค่าล้วน ไม่มีสูตร) สำหรับส่งให้ผู้บริหาร */
export async function exportXlsx(repo: Repo): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook()
  const add = (name: string, header: string[], data: unknown[][]) => {
    const ws = wb.addWorksheet(name)
    ws.addRow(header).font = { bold: true }
    ws.views = [{ state: 'frozen', ySplit: 1 }]
    data.forEach((r) => ws.addRow(r))
    ws.columns.forEach((c) => (c.width = 18))
  }
  const big = { limit: 1_000_000 }
  add('Team Master', ['ชื่อทีม', 'หมายเหตุ'], (await repo.listTeams()).map((t) => [t.name, t.note]))
  const res = (await repo.listResources({ ...big, asOf: todayIso() })).rows
  add('Resources', ['Resource ID', 'ชื่อ', 'Role', 'Position', 'Level', 'Skill', 'สถานะพนักงาน', 'Utilization %', 'Available %', 'สถานะ Resource', 'หมายเหตุ'],
    res.map((r) => [r.id, r.name, r.role, r.position, r.level, r.skill, r.status, r.utilization, r.available, r.resourceStatus, r.note]))
  add('Allocation', ['ID', 'Resource ID', 'ชื่อ', 'Role', 'Project', 'Requester', 'งาน', 'Allocation %', 'Start', 'End', 'สถานะ', 'หมายเหตุ', 'จาก Demand'],
    (await repo.listAllocations(big)).rows.map((a) => [a.code, a.resourceId, a.resourceName, a.role, a.project, a.team, a.task, a.pct, a.startDate, a.endDate, a.status, a.note, a.demandCode]))
  // 1 แถว = 1 Role ของ Demand (Request ID ซ้ำได้) คอลัมน์ L = จำนวนที่ assign แล้ว
  add('Demand', ['Request ID', 'วันที่ขอ', 'Requester', 'Project', 'Role', 'จำนวน', 'Level/Skill', 'เริ่ม', 'สิ้นสุด', 'Priority', 'สถานะ', 'Assign แล้ว'],
    (await repo.listDemands(big)).rows.flatMap((d) =>
      d.lines.map((l) => [d.code, d.requestedOn, d.team, d.project, l.role, l.headcount, l.levelSkill, d.startDate, d.endDate, d.priority, d.status, l.assigned]),
    ))
  const buf = await wb.xlsx.writeBuffer()
  return new Uint8Array(buf as ArrayBuffer)
}
