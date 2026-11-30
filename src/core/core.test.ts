import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { createApi } from './index.js'

const SAMPLE = 'samples/Resource_Planning_v1.2.xlsx'

describe.skipIf(!existsSync(SAMPLE))('import ไฟล์ Excel v1.2 แล้วตัวเลขต้องตรงกับ Excel', () => {
  it('Dashboard ณ 2026-11-27 ตรงกับค่า cached ใน Excel', async () => {
    const api = createApi(':memory:')
    const s = await api.importXlsx(new Uint8Array(readFileSync(SAMPLE)))
    expect(s).toMatchObject({ resources: 24, allocations: 32, demands: 6 })

    const d = await api.dashboard('2026-11-27')
    expect(d.activeResources).toBe(24)
    expect(d.availableFte).toBeCloseTo(7.5, 5)
    const role = (r: string) => d.byRole.find((x) => x.role === r)!
    expect(role('Dev')).toMatchObject({ headcount: 14, allocatedFte: 8.1, availableFte: 5.9, availablePeople: 7 })
    expect(role('SA')).toMatchObject({ headcount: 7, allocatedFte: 6.1, availableFte: 0.9, availablePeople: 1 })
    expect(role('BA')).toMatchObject({ headcount: 3, allocatedFte: 2.3, availableFte: 0.7, availablePeople: 1 })
    expect(d.availableList.map((r) => r.id)).toEqual(['BA003', 'DEV002', 'DEV003', 'DEV004', 'DEV005', 'DEV007', 'DEV010', 'DEV011', 'SA005'].sort((a, b) => a.localeCompare(b)))
  })

  it('เตือนเมื่อ allocation รวมเกิน 100% และคืนช่วงที่ไม่ซ้อนทับว่าไม่เตือน', async () => {
    const api = createApi(':memory:')
    await api.importXlsx(new Uint8Array(readFileSync(SAMPLE)))
    const base = { resourceId: 'BA001', project: 'X', team: '', task: '', pct: 0.5, status: 'Active' as const, note: '' }
    const over = await api.saveAllocation({ ...base, startDate: '2026-12-01', endDate: '2026-12-10' })
    expect(over.warnings.length).toBe(1)
    const far = await api.saveAllocation({ ...base, startDate: '2030-01-01', endDate: '2030-02-01' })
    expect(far.warnings).toEqual([])
  })

  it('ลบ resource ที่มี allocation ไม่ได้ และ export เป็น xlsx ได้', async () => {
    const api = createApi(':memory:')
    await api.importXlsx(new Uint8Array(readFileSync(SAMPLE)))
    await expect(api.deleteResource('DEV011')).rejects.toThrow(/ลบไม่ได้/)
    const out = await api.exportXlsx()
    expect(out.length).toBeGreaterThan(1000)
    // round trip: export แล้ว import กลับต้องไม่ error และจำนวนข้อมูลต้องเท่าเดิม
    const before = await api.importXlsx(new Uint8Array(readFileSync(SAMPLE)))
    const api2 = createApi(':memory:')
    const after = await api2.importXlsx(out)
    expect(after).toEqual(before)
  })

  it('Team Master: import หมายเหตุ, เปลี่ยนชื่อแล้ว cascade, ลบทีมที่ถูกใช้ไม่ได้', async () => {
    const api = createApi(':memory:')
    await api.importXlsx(new Uint8Array(readFileSync(SAMPLE)))
    const teams = await api.listTeams()
    expect(teams).toHaveLength(9)
    const t = teams.find((x) => x.name === 'Digital Wealth Platforms')!
    expect(t.note).toBe('ทีมพี่ปุ๊ก')
    expect(t.allocations).toBeGreaterThan(0)

    await expect(api.deleteTeam(t.name)).rejects.toThrow(/ลบไม่ได้/)
    await expect(api.saveTeam({ name: 'HR', note: '' })).rejects.toThrow(/มีทีม/)
    await expect(api.saveTeam({ name: 'HR', note: '' }, 'Digital Academy')).rejects.toThrow(/มีทีม/)

    await api.saveTeam({ name: 'Wealth', note: 'x' }, t.name)
    const after = (await api.listTeams()).find((x) => x.name === 'Wealth')!
    expect(after.allocations).toBe(t.allocations)
    expect(after.demands).toBe(t.demands)
    expect((await api.listTeams()).some((x) => x.name === t.name)).toBe(false)

    await api.saveTeam({ name: 'New Team', note: '' })
    await api.deleteTeam('New Team')
    expect(await api.teams()).not.toContain('New Team')
  })

  it('ตัวกรองละเอียด: ผล SQL ต้องตรงกับการกรองด้วย JS และ total ถูกต้อง', async () => {
    const api = createApi(':memory:')
    await api.importXlsx(new Uint8Array(readFileSync(SAMPLE)))
    const all = (await api.listAllocations({ limit: 1000 })).rows
    const asOf = '2026-11-27'
    const res = (await api.listResources({ limit: 1000, asOf })).rows

    // Resource: สถานะ (computed จาก allocation) + available ขั้นต่ำ
    for (const st of ['Available', 'Fully Allocated', 'Unassigned', 'Inactive'])
      expect((await api.listResources({ asOf, filters: { resourceStatus: st } })).total).toBe(res.filter((r) => r.resourceStatus === st).length)
    expect((await api.listResources({ asOf, filters: { resourceStatus: 'Available' } })).total).toBe(9)
    const hi = await api.listResources({ asOf, filters: { minAvailable: '90' } })
    expect(hi.rows.map((r) => r.id)).toEqual(res.filter((r) => r.available >= 0.9).map((r) => r.id))
    expect((await api.listResources({ asOf, filters: { role: 'SA', resourceStatus: 'Available' } })).rows.map((r) => r.id)).toEqual(['SA005'])

    // Allocation: ทีม / ช่วงวันที่คาบเกี่ยว / % / รวมกับคำค้น / paging ยังนับ total ถูก
    const team = all[0].team
    expect((await api.listAllocations({ limit: 1000, filters: { team } })).total).toBe(all.filter((a) => a.team === team).length)
    const win = { from: '2026-12-20', to: '2026-12-31' }
    expect((await api.listAllocations({ limit: 1000, filters: win })).total).toBe(all.filter((a) => a.endDate >= win.from && a.startDate <= win.to).length)
    expect((await api.listAllocations({ limit: 1000, filters: { pctMin: '50' } })).total).toBe(all.filter((a) => a.pct >= 0.5).length)
    const some = await api.listAllocations({ q: 'dev', limit: 2, offset: 0, filters: { status: 'Active', role: 'Dev' } })
    expect(some.rows.length).toBeLessThanOrEqual(2)
    const hay = (a: (typeof all)[number]) => [a.resourceId, a.resourceName, a.project, a.team, a.task].join('|').toLowerCase()
    const expected = all.filter((a) => a.status === 'Active' && a.role === 'Dev' && hay(a).includes('dev'))
    expect(expected.length).toBeGreaterThan(2) // กันเทสว่างเปล่า: ต้องมากกว่า limit จึงพิสูจน์ว่า total นับก่อนตัดหน้า
    expect(some.total).toBe(expected.length)

    // Demand: วันที่ว่างถือว่าเปิดอยู่
    const dem = (await api.listDemands({ limit: 1000 })).rows
    expect((await api.listDemands({ filters: { role: 'Dev', status: 'Filled' } })).total).toBe(dem.filter((d) => d.lines.some((l) => l.role === 'Dev') && d.status === 'Filled').length)
    expect((await api.listDemands({ filters: { from: '2030-01-01' } })).total).toBe(dem.filter((d) => !d.endDate || d.endDate >= '2030-01-01').length)

    // ปลอดภัย: key ที่ไม่รู้จักถูกข้าม, ค่าแปลกๆ ไม่ทำให้ SQL พัง/รั่ว, ค่าว่างไม่กรอง
    expect((await api.listAllocations({ filters: { bogus: 'x', team: '' } })).total).toBe(all.length)
    expect((await api.listAllocations({ filters: { team: "' OR 1=1 --" } })).total).toBe(0)
    expect((await api.listAllocations({ filters: { project: '%' } })).total).toBe(all.filter((a) => a.project.includes('%')).length)
  })

  it('Dashboard charts: ตัวเลขต้องสอดคล้องกับ Dashboard เดิม', async () => {
    const api = createApi(':memory:')
    await api.importXlsx(new Uint8Array(readFileSync(SAMPLE)))
    const asOf = '2026-11-27'
    const d = await api.dashboard(asOf)
    const c = await api.dashboardCharts({ asOf, months: 12 })

    // forecast จุดแรก = Available FTE ปัจจุบันต่อ Role; จุดท้าย (หลังทุกงานจบ) = ทุกคนว่าง
    expect(c.forecast.dates).toHaveLength(53)
    for (const r of d.byRole) expect(c.forecast.roles.find((x) => x.role === r.role)!.available[0]).toBeCloseTo(r.availableFte, 5)
    const last = c.forecast.roles.reduce((s, r) => s + r.available.at(-1)!, 0)
    expect(last).toBeCloseTo(d.activeResources, 5)
    expect(c.forecast.dates[1]).toBe('2026-12-04')

    // by team/project: ผลรวม FTE ที่ใช้ไป = Allocated FTE ใน Dashboard
    const allocated = d.byRole.reduce((s, r) => s + r.allocatedFte, 0)
    expect(c.byTeam.reduce((s, r) => s + r.fte, 0)).toBeCloseTo(allocated, 5)
    expect(c.byProject.reduce((s, r) => s + r.fte, 0)).toBeCloseTo(allocated, 5)
    expect(c.utilization).toHaveLength(24)

    // จัดกลุ่มต้องเป็นรายทีม/รายโปรเจกต์จริง (เคยพลาดจัดกลุ่มเป็นรายคน): เทียบกับการรวมด้วย JS
    const allAllocs = (await api.listAllocations({ limit: 1000, filters: { status: 'Active' } })).rows.filter((a) => a.startDate <= asOf && a.endDate >= asOf)
    const group = (key: 'team' | 'project', fb: string) => {
      const m = new Map<string, number>()
      for (const a of allAllocs) m.set(a[key] || fb, (m.get(a[key] || fb) ?? 0) + a.pct)
      return m
    }
    for (const [rows, m] of [[c.byTeam, group('team', '(ไม่ระบุทีม)')], [c.byProject, group('project', '(ไม่ระบุ)')]] as const) {
      expect(new Set(rows.map((r) => r.name)).size).toBe(rows.length) // ชื่อไม่ซ้ำ
      expect(rows.length).toBeLessThanOrEqual(11) // top 10 + อื่นๆ
      for (const r of rows.filter((x) => !x.name.startsWith('อื่นๆ'))) expect(r.fte).toBeCloseTo(m.get(r.name)!, 5)
      expect(rows[0].fte).toBe(Math.max(...[...m.values()].map((v) => Math.round(v * 10000) / 10000)))
    }
    expect(c.utilization[0].utilization).toBeGreaterThanOrEqual(c.utilization.at(-1)!.utilization)

    // Planned: ไม่นับโดยดีฟอลต์ แต่นับเมื่อเปิดสวิตช์ (และทำให้ว่างน้อยลง)
    await api.saveAllocation({ resourceId: 'DEV002', project: 'Future', team: '', task: '', pct: 0.5, startDate: '2026-12-10', endDate: '2027-03-01', status: 'Planned', note: '' })
    const without = await api.dashboardCharts({ asOf, months: 6 })
    const withP = await api.dashboardCharts({ asOf, months: 6, includePlanned: true })
    const dev = (x: typeof c) => x.forecast.roles.find((r) => r.role === 'Dev')!.available
    const i = without.forecast.dates.indexOf('2026-12-11')
    expect(dev(withP)[i]).toBeCloseTo(dev(without)[i] - 0.5, 5)
    expect(dev(withP)[0]).toBeCloseTo(dev(without)[0], 5)

    // Demand เปิดใหม่ → นับใน requested
    await api.saveDemand({ team: '', project: 'X', lines: [{ role: 'SA', headcount: 2, levelSkill: '' }], priority: 'High', status: 'New' })
    await api.saveDemand({ team: '', project: 'Y', lines: [{ role: 'SA', headcount: 5, levelSkill: '' }], priority: 'Low', status: 'Filled' })
    expect((await api.dashboardCharts({ asOf })).demandVsCapacity.find((r) => r.role === 'SA')!.requested).toBe(2)
  })

  it('Demand หลาย Role + Assign → สร้าง Allocation, นับจำนวน, สถานะอัตโนมัติ', async () => {
    const api = createApi(':memory:')
    await api.importXlsx(new Uint8Array(readFileSync(SAMPLE)))
    const asOf = '2026-11-27'
    const d = await api.saveDemand({
      requestedOn: asOf, team: 'HR', project: 'HR Portal', startDate: '2027-01-05', endDate: '2027-03-31', priority: 'High', status: 'New',
      lines: [{ role: 'Dev', headcount: 2, levelSkill: 'React' }, { role: 'SA', headcount: 1, levelSkill: 'API' }, { role: 'BA', headcount: 1, levelSkill: '' }],
    })
    expect(d.lines.map((l) => [l.role, l.headcount, l.assigned])).toEqual([['Dev', 2, 0], ['SA', 1, 0], ['BA', 1, 0]])
    const [dev, sa, ba] = d.lines
    const base = { pct: 0.5, startDate: '2027-01-05', endDate: '2027-03-31', status: 'Active' as const, task: '', note: '' }

    // assign 1 ใน 2 Dev → Allocation ใหม่ใช้ project/ทีมของ demand และผูกกับ Role
    const a1 = await api.assignDemand(dev.id, { ...base, resourceId: 'DEV002' })
    expect(a1.warnings).toEqual([])
    expect(a1.demand.status).toBe('Partially Filled')
    expect(a1.demand.lines[0].assigned).toBe(1)
    const al = (await api.listAllocations({ filters: { demand: String(d.id) } })).rows
    expect(al).toHaveLength(1)
    expect(al[0]).toMatchObject({ resourceId: 'DEV002', project: 'HR Portal', team: 'HR', task: 'React', demandCode: d.code, demandLineId: dev.id, pct: 0.5 })

    // ซ้ำคนเดิมใน Role เดิมไม่ได้; Role ไม่ตรง/เกินจำนวนที่ขอ → ได้แต่เตือน
    await expect(api.assignDemand(dev.id, { ...base, resourceId: 'DEV002' })).rejects.toThrow(/ถูก assign ใน Role นี้แล้ว/)
    const wrong = await api.assignDemand(ba.id, { ...base, resourceId: 'DEV003' })
    expect(wrong.warnings.join()).toMatch(/ไม่ตรงกับที่ขอ/)
    await api.assignDemand(dev.id, { ...base, resourceId: 'DEV003' })
    const over = await api.assignDemand(dev.id, { ...base, resourceId: 'DEV004' })
    expect(over.warnings.join()).toMatch(/เกินจำนวนที่ขอ/)

    // ครบทุก Role → Filled; ลบ allocation → ถอยสถานะลงอัตโนมัติ
    await api.assignDemand(sa.id, { ...base, resourceId: 'SA005' })
    expect((await api.getDemand(d.id)).status).toBe('Filled')
    const toDelete = (await api.listAllocations({ filters: { demand: String(d.id), resourceId: 'SA005' } })).rows[0]
    await api.deleteAllocation(toDelete.id)
    const afterDel = await api.getDemand(d.id)
    expect(afterDel.lines.find((l) => l.role === 'SA')!.assigned).toBe(0)
    expect(afterDel.status).toBe('Partially Filled')

    // Demand vs Capacity นับเฉพาะที่ "ยังขาด" (ที่ขอ − ที่ assign แล้ว) ไม่ติดลบ
    const c = await api.dashboardCharts({ asOf })
    const req = (r: string) => c.demandVsCapacity.find((x) => x.role === r)!.requested
    expect([req('Dev'), req('SA'), req('BA')]).toEqual([0, 1, 0]) // Dev ครบ(เกิน 1), SA ขาด 1, BA มีคนไม่ตรง Role แต่นับว่าได้ 1

    // แก้ไข: เพิ่ม/ลบ Role ได้ แต่ลบ Role ที่ assign แล้วไม่ได้
    const edit = (lines: any[]) => api.saveDemand({ ...afterDel, lines } as any, d.id)
    await expect(edit(afterDel.lines.filter((l) => l.role !== 'Dev'))).rejects.toThrow(/ลบ Role นี้ไม่ได้/)
    const added = await edit([...afterDel.lines, { role: 'Dev', headcount: 1, levelSkill: 'QA' }])
    expect(added.lines).toHaveLength(4)
    expect(added.lines.filter((l) => l.id === dev.id)).toHaveLength(1) // Role เดิมคง id เดิม
    await expect(api.saveDemand({ team: '', project: 'X', lines: [], priority: 'Low', status: 'New' } as any)).rejects.toThrow()

    // ค้น/กรองตาม Role ใน lines
    expect((await api.listDemands({ filters: { role: 'BA' } })).rows.some((x) => x.id === d.id)).toBe(true)
    expect((await api.listDemands({ q: 'React' })).rows.map((x) => x.id)).toEqual([d.id])

    // ลบ demand: allocation ยังอยู่ แต่ไม่ผูกแล้ว
    await api.deleteDemand(d.id)
    const left = (await api.listAllocations({ q: 'HR Portal', limit: 50 })).rows
    expect(left.length).toBeGreaterThan(0)
    expect(left.every((x) => x.demandCode === null)).toBe(true)
  })

  it('Demand ที่ import จาก Excel ไม่ถูกทับสถานะเมื่อแก้ไข (ไม่มีการ assign)', async () => {
    const api = createApi(':memory:')
    await api.importXlsx(new Uint8Array(readFileSync(SAMPLE)))
    const filled = (await api.listDemands({ limit: 10 })).rows.find((d) => d.status === 'Filled')!
    expect(filled.lines).toHaveLength(1)
    const saved = await api.saveDemand({ ...filled, priority: 'Low', lines: filled.lines } as any, filled.id)
    expect(saved.status).toBe('Filled')
  })

  it('migrate ฐานข้อมูลเวอร์ชันเก่า (demand 1 แถว = 1 role) → demand_lines โดยข้อมูลไม่หาย', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rp-')), 'old.db')
    const old = new DatabaseSync(file)
    old.exec(`
      CREATE TABLE teams (name TEXT PRIMARY KEY, note TEXT NOT NULL DEFAULT '');
      CREATE TABLE resources (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, position TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT '',
        skill TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Active', start_date TEXT, note TEXT NOT NULL DEFAULT '');
      CREATE TABLE allocations (id INTEGER PRIMARY KEY AUTOINCREMENT, resource_id TEXT NOT NULL REFERENCES resources(id), project TEXT NOT NULL,
        team TEXT NOT NULL DEFAULT '', task TEXT NOT NULL DEFAULT '', pct REAL NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Active', note TEXT NOT NULL DEFAULT '');
      CREATE TABLE demands (id INTEGER PRIMARY KEY AUTOINCREMENT, requested_on TEXT, team TEXT NOT NULL DEFAULT '', project TEXT NOT NULL, role TEXT NOT NULL,
        headcount INTEGER NOT NULL DEFAULT 1, level_skill TEXT NOT NULL DEFAULT '', start_date TEXT, end_date TEXT,
        priority TEXT NOT NULL DEFAULT 'Medium', status TEXT NOT NULL DEFAULT 'New');
      INSERT INTO resources(id,name,role) VALUES ('DEV001','A','Dev');
      INSERT INTO allocations(resource_id,project,pct,start_date,end_date) VALUES ('DEV001','P',0.5,'2026-01-01','2026-12-31');
      INSERT INTO demands(requested_on,team,project,role,headcount,level_skill,priority,status) VALUES ('2026-05-01','HR','Old A','Dev',3,'Go','High','New');
      INSERT INTO demands(project,role,headcount,status) VALUES ('Old B','SA',1,'Filled');
      PRAGMA user_version = 2;
    `)
    old.close()
    const api = createApi(file) // เปิดครั้งแรก → migrate
    const rows = (await api.listDemands({ limit: 10 })).rows.sort((a, b) => a.id - b.id)
    expect(rows.map((r) => [r.project, r.priority, r.status, r.lines.map((l) => [l.role, l.headcount, l.levelSkill, l.assigned])])).toEqual([
      ['Old A', 'High', 'New', [['Dev', 3, 'Go', 0]]],
      ['Old B', 'Medium', 'Filled', [['SA', 1, '', 0]]],
    ])
    expect((await api.listAllocations({})).total).toBe(1)
    createApi(file) // เปิดซ้ำต้องไม่ migrate ซ้ำ/ไม่พัง
    expect((await api.listDemands({})).total).toBe(2)
  })

  it('หน้า Allocation เลือกผูกกับ Demand ได้ (สร้าง/แก้/ยกเลิกการผูก) และสถานะ Demand ตามไปด้วย', async () => {
    const api = createApi(':memory:')
    await api.importXlsx(new Uint8Array(readFileSync(SAMPLE)))
    const d1 = await api.saveDemand({ team: 'HR', project: 'P1', priority: 'Low', status: 'New', lines: [{ role: 'Dev', headcount: 1, levelSkill: '' }] })
    const d2 = await api.saveDemand({ team: 'HR', project: 'P2', priority: 'Low', status: 'New', lines: [{ role: 'Dev', headcount: 1, levelSkill: '' }] })
    const [l1, l2] = [d1.lines[0].id, d2.lines[0].id]
    const base = { project: 'P1', team: 'HR', task: '', pct: 0.4, startDate: '2027-02-01', endDate: '2027-02-28', status: 'Active' as const, note: '' }

    // สร้างพร้อมผูก → นับ + Filled (ขอ 1 คน)
    const a = await api.saveAllocation({ ...base, resourceId: 'DEV002', demandLineId: l1 })
    expect(a.warnings).toEqual([])
    expect((await api.getDemand(d1.id)).status).toBe('Filled')
    expect((await api.listAllocations({ filters: { demand: String(d1.id) } })).rows[0]).toMatchObject({ demandCode: d1.code, demandLineId: l1 })

    // แก้ไขโดยไม่ส่ง demandLineId → คงการผูกเดิม
    await api.saveAllocation({ ...base, resourceId: 'DEV002', note: 'x' }, a.id)
    expect((await api.getDemand(d1.id)).lines[0].assigned).toBe(1)

    // คนอื่นผูกเพิ่มใน Role เต็มแล้ว → เตือนเกิน; คนเดิมซ้ำ → error
    expect((await api.saveAllocation({ ...base, resourceId: 'DEV003', demandLineId: l1 })).warnings.join()).toMatch(/เกินจำนวนที่ขอ/)
    await expect(api.saveAllocation({ ...base, resourceId: 'DEV002', demandLineId: l1 })).rejects.toThrow(/ถูก assign ใน Role นี้แล้ว/)

    // ย้ายการผูกไป Demand อื่น → ทั้งสองใบคำนวณสถานะใหม่
    await api.saveAllocation({ ...base, resourceId: 'DEV002', demandLineId: l2 }, a.id)
    expect((await api.getDemand(d2.id)).status).toBe('Filled')
    expect((await api.getDemand(d1.id)).lines[0].assigned).toBe(1) // เหลือ DEV003

    // ยกเลิกการผูก (null) → Demand ถอยสถานะ; Cancelled ไม่นับ
    await api.saveAllocation({ ...base, resourceId: 'DEV002', demandLineId: null }, a.id)
    expect((await api.getDemand(d2.id)).status).toBe('Reviewing')
    expect((await api.getDemand(d2.id)).lines[0].assigned).toBe(0)
    const other = (await api.listAllocations({ filters: { demand: String(d1.id) } })).rows[0]
    await api.saveAllocation({ ...base, resourceId: 'DEV003', status: 'Cancelled' }, other.id)
    expect((await api.getDemand(d1.id)).lines[0].assigned).toBe(0)

    // Role ที่ไม่มีอยู่จริง
    await expect(api.saveAllocation({ ...base, resourceId: 'DEV004', demandLineId: 99999 })).rejects.toThrow(/ไม่พบรายการ Role/)
  })
})
