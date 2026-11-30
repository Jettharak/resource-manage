import { useState } from 'react'
import { ALLOC_STATUS, DEMAND_STATUS, PRIORITIES, ROLES } from '../../core/types'
import type { Demand, DemandLine } from '../../core/types'
import { api } from './api'
import { Modal, pct, useAsync } from './ui'

const today = () => new Date().toLocaleDateString('sv-SE') // YYYY-MM-DD ตามเวลาเครื่อง

interface LineRow {
  id?: number
  role: string
  headcount: number | string
  levelSkill: string
  assigned: number
}

/** เพิ่ม/แก้ไข Demand: 1 ใบมีได้หลาย Role (ระบุจำนวนคนต่อ Role) และ Assign คนเข้าแต่ละ Role ได้เลย */
export function DemandDialog(props: { demand?: Demand; onClose: () => void; onChanged: () => void }) {
  const [saved, setSaved] = useState<Demand | undefined>(props.demand)
  const d0 = props.demand
  const [form, setForm] = useState({
    requestedOn: d0?.requestedOn ?? today(),
    team: d0?.team ?? '',
    project: d0?.project ?? '',
    startDate: d0?.startDate ?? '',
    endDate: d0?.endDate ?? '',
    priority: d0?.priority ?? 'Medium',
    status: d0?.status ?? 'New',
  })
  const [lines, setLines] = useState<LineRow[]>(
    d0 ? d0.lines.map((l) => ({ ...l })) : [{ role: 'Dev', headcount: 1, levelSkill: '', assigned: 0 }],
  )
  const [err, setErr] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [assigning, setAssigning] = useState<DemandLine>()
  const [version, setVersion] = useState(0)

  const { data: teams } = useAsync(() => api.teams(), [])
  const { data: allocs } = useAsync(
    async () => (saved ? (await api.listAllocations({ filters: { demand: String(saved.id) }, limit: 1000 })).rows : []),
    [saved?.id, version],
  )

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }))
  const setLine = (i: number, patch: Partial<LineRow>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  const totalHead = lines.reduce((s, l) => s + (Number(l.headcount) || 0), 0)
  const totalAssigned = lines.reduce((s, l) => s + Math.min(l.assigned, Number(l.headcount) || 0), 0)

  /** อัปเดตจำนวนที่ assign / สถานะ จากเซิร์ฟเวอร์ โดยไม่ทับสิ่งที่ผู้ใช้กำลังพิมพ์ค้างไว้ */
  const mergeFromServer = (d: Demand) => {
    setSaved(d)
    setLines((ls) => ls.map((l) => (l.id ? { ...l, assigned: d.lines.find((x) => x.id === l.id)?.assigned ?? l.assigned } : l)))
    setForm((f) => ({ ...f, status: d.status }))
    setVersion((v) => v + 1)
    setNotice('Assign แล้ว — สร้าง Allocation ให้เรียบร้อย (ดูได้ที่แท็บ Allocation)')
    props.onChanged()
  }

  const save = async () => {
    setBusy(true)
    setErr(undefined)
    setNotice(undefined)
    try {
      const d = await api.saveDemand(
        {
          requestedOn: form.requestedOn || null,
          team: form.team,
          project: form.project,
          startDate: form.startDate || null,
          endDate: form.endDate || null,
          priority: form.priority as Demand['priority'],
          status: form.status as Demand['status'],
          lines: lines.map((l) => ({ id: l.id, role: l.role as (typeof ROLES)[number], headcount: Number(l.headcount), levelSkill: l.levelSkill })),
        },
        saved?.id,
      )
      setSaved(d)
      setForm((f) => ({ ...f, status: d.status }))
      setLines(d.lines.map((l) => ({ ...l })))
      setVersion((v) => v + 1)
      props.onChanged()
      setNotice(saved ? 'บันทึกแล้ว' : `บันทึกแล้ว (${d.code}) — ตอนนี้ Assign คนเข้าแต่ละ Role ได้เลย`)
    } catch (e: any) {
      setErr(e.message ?? String(e))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!saved || !confirm(`ลบ ${saved.code}?\nAllocation ที่สร้างจาก Demand นี้จะยังคงอยู่ (แต่ไม่ผูกกับ Demand แล้ว)`)) return
    setBusy(true)
    try {
      await api.deleteDemand(saved.id)
      props.onChanged()
      props.onClose()
    } catch (e: any) {
      setErr(e.message ?? String(e))
      setBusy(false)
    }
  }

  const assignedFor = (lineId?: number) => (lineId ? (allocs ?? []).filter((a) => a.demandLineId === lineId) : [])

  return (
    <>
      <Modal wide title={saved ? `แก้ไข Demand ${saved.code}` : 'เพิ่ม Demand'} onClose={props.onClose}>
        <div className="form">
          <label>
            <span>Project *</span>
            <input value={form.project} onChange={(e) => set('project', e.target.value)} />
          </label>
          <label>
            <span>Requester / ทีม</span>
            <select value={form.team} onChange={(e) => set('team', e.target.value)}>
              <option value="" />
              {(teams ?? []).map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            <span>วันที่ขอ</span>
            <input type="date" value={form.requestedOn} onChange={(e) => set('requestedOn', e.target.value)} />
          </label>
          <label>
            <span>Priority</span>
            <select value={form.priority} onChange={(e) => set('priority', e.target.value)}>
              {PRIORITIES.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label>
            <span>ต้องการเริ่ม</span>
            <input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
          </label>
          <label>
            <span>ต้องการสิ้นสุด</span>
            <input type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} />
          </label>
          <label>
            <span>สถานะ {saved && totalAssigned > 0 && <em className="muted">(ปรับอัตโนมัติตามจำนวนที่ assign)</em>}</span>
            <select value={form.status} onChange={(e) => set('status', e.target.value)}>
              {DEMAND_STATUS.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>

        <h4 className="sect">
          Role ที่ต้องการ{' '}
          <span className="muted">
            · รวม {totalHead} คน{saved ? ` · assign แล้ว ${totalAssigned}` : ''}
          </span>
        </h4>
        <div className="lines">
          <div className="line head">
            <span>Role</span>
            <span>จำนวนคน</span>
            <span>Level / Skill</span>
            <span>Assign แล้ว</span>
            <span />
          </div>
          {lines.map((l, i) => {
            const people = assignedFor(l.id)
            return (
              <div className="lineblock" key={l.id ?? `new-${i}`}>
                <div className="line">
                  <select value={l.role} onChange={(e) => setLine(i, { role: e.target.value })} aria-label="Role">
                    {ROLES.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                  <input type="number" min={1} value={l.headcount} onChange={(e) => setLine(i, { headcount: e.target.value })} aria-label="จำนวนคน" />
                  <input value={l.levelSkill} placeholder="เช่น Senior, React" onChange={(e) => setLine(i, { levelSkill: e.target.value })} aria-label="Level / Skill" />
                  <span className={l.id && l.assigned >= Number(l.headcount) ? 'ok' : 'muted'}>{l.id ? `${l.assigned} / ${l.headcount}` : '—'}</span>
                  <span className="lineact">
                    <button
                      disabled={!l.id || busy}
                      title={l.id ? 'เลือกคนเข้า Role นี้ แล้วสร้าง Allocation ให้' : 'บันทึก Demand ก่อนจึงจะ Assign ได้'}
                      onClick={() => setAssigning({ id: l.id!, role: l.role, headcount: Number(l.headcount), levelSkill: l.levelSkill, assigned: l.assigned })}
                    >
                      + Assign
                    </button>
                    <button
                      disabled={lines.length === 1 || l.assigned > 0}
                      title={l.assigned > 0 ? 'ลบไม่ได้: มีการ assign แล้ว' : 'ลบ Role นี้'}
                      aria-label="ลบ Role"
                      onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                    >
                      ✕
                    </button>
                  </span>
                </div>
                {people.length > 0 && (
                  <ul className="assigned">
                    {people.map((a) => (
                      <li key={a.id} className={a.status === 'Cancelled' ? 'cancelled' : ''}>
                        <b>{a.resourceId}</b> {a.resourceName} · {pct(a.pct)} · {a.startDate} → {a.endDate} · {a.status}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </div>
        <button onClick={() => setLines((ls) => [...ls, { role: 'Dev', headcount: 1, levelSkill: '', assigned: 0 }])}>+ เพิ่ม Role</button>

        {err && <p className="error">{err}</p>}
        {notice && <p className="ok">{notice}</p>}
        <div className="actions">
          {saved && (
            <button className="danger" disabled={busy} onClick={remove}>
              ลบ
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button onClick={props.onClose}>{saved ? 'ปิด' : 'ยกเลิก'}</button>
          <button className="primary" disabled={busy} onClick={save}>
            บันทึก
          </button>
        </div>
      </Modal>
      {assigning && saved && (
        <AssignDialog
          demand={saved}
          line={assigning}
          taken={new Set(assignedFor(assigning.id).filter((a) => a.status !== 'Cancelled').map((a) => a.resourceId))}
          onDone={mergeFromServer}
          onClose={() => setAssigning(undefined)}
        />
      )}
    </>
  )
}

/** เลือกคนเข้า Role หนึ่งของ Demand → สร้าง Allocation (Project/ทีม มาจาก Demand) */
function AssignDialog(props: { demand: Demand; line: DemandLine; taken: Set<string>; onDone: (d: Demand) => void; onClose: () => void }) {
  const { demand, line } = props
  const [allRoles, setAllRoles] = useState(false)
  const [f, setF] = useState({
    resourceId: '',
    pct: '100',
    startDate: demand.startDate ?? today(),
    endDate: demand.endDate ?? '',
    status: 'Active',
    task: '',
    note: '',
  })
  const [err, setErr] = useState<string>()
  const [warnings, setWarnings] = useState<string[]>()
  const [busy, setBusy] = useState(false)

  // ว่างกี่ % นับ ณ วันเริ่มงาน; เรียงคนที่ว่างมากสุดก่อน
  const { data: cands } = useAsync(async () => {
    const r = await api.listResources({
      limit: 100000,
      asOf: f.startDate || today(),
      filters: { status: 'Active', ...(allRoles ? {} : { role: line.role }) },
    })
    return r.rows.sort((a, b) => b.available - a.available || a.id.localeCompare(b.id))
  }, [allRoles, f.startDate, line.role])

  const chosen = cands?.find((r) => r.id === f.resourceId)
  const pctNum = Number(f.pct)
  const over = chosen && pctNum / 100 > chosen.available + 1e-9
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }))

  const pick = (id: string) => {
    const r = cands?.find((x) => x.id === id)
    setF((p) => ({ ...p, resourceId: id, pct: r && r.available > 0 ? String(Math.round(r.available * 100)) : '100' })) // ตั้งต้นเท่าที่ว่าง
  }

  const submit = async () => {
    setBusy(true)
    setErr(undefined)
    try {
      if (!f.resourceId) throw new Error('เลือกคนก่อน')
      if (!(pctNum > 0 && pctNum <= 100)) throw new Error('Allocation % ต้องอยู่ระหว่าง 1–100')
      if (!f.startDate || !f.endDate) throw new Error('ระบุวันเริ่มและวันสิ้นสุดของ Allocation')
      const r = await api.assignDemand(line.id, {
        resourceId: f.resourceId, pct: pctNum / 100, startDate: f.startDate, endDate: f.endDate,
        status: f.status as 'Active', task: f.task, note: f.note,
      })
      props.onDone(r.demand)
      if (r.warnings.length) {
        setWarnings(r.warnings)
        setBusy(false)
      } else props.onClose()
    } catch (e: any) {
      setErr(e.message ?? String(e))
      setBusy(false)
    }
  }

  return (
    <Modal title={`Assign เข้า ${demand.code} · ${line.role} (${line.assigned}/${line.headcount})`} onClose={props.onClose}>
      <p className="muted sub">
        สร้าง Allocation ให้ Project <b>{demand.project}</b>
        {demand.team ? ` · ${demand.team}` : ''}
        {line.levelSkill ? ` · ต้องการ ${line.levelSkill}` : ''}
      </p>
      <div className="form">
        <label className="span2">
          <span>เลือกคน * (เรียงคนที่ว่างมากสุดก่อน นับ ณ {f.startDate || 'วันนี้'})</span>
          <select value={f.resourceId} onChange={(e) => pick(e.target.value)} disabled={!!warnings}>
            <option value="">— เลือก —</option>
            {(cands ?? []).map((r) => (
              <option key={r.id} value={r.id} disabled={props.taken.has(r.id)}>
                {r.id} · {r.name} — ว่าง {pct(r.available)}
                {r.role !== line.role ? ` [${r.role}]` : ''}
                {props.taken.has(r.id) ? ' (assign แล้ว)' : ''}
              </option>
            ))}
          </select>
          {cands && cands.length === 0 && <em className="muted">ไม่มีพนักงาน Active ใน Role นี้ (ลองเปิด "แสดงทุก Role")</em>}
        </label>
        <div className="span2">
          <label className="checkrow">
            <input type="checkbox" checked={allRoles} onChange={(e) => setAllRoles(e.target.checked)} disabled={!!warnings} />
            แสดงพนักงานทุก Role (ไม่เฉพาะ {line.role})
          </label>
        </div>
        <label>
          <span>Allocation % *</span>
          <input type="number" min={1} max={100} step={5} value={f.pct} onChange={(e) => set('pct', e.target.value)} disabled={!!warnings} />
          {over && <em className="warn-text">เกินที่ว่าง ({pct(chosen!.available)}) → รวมจะเกิน 100%</em>}
        </label>
        <label>
          <span>สถานะ Allocation</span>
          <select value={f.status} onChange={(e) => set('status', e.target.value)} disabled={!!warnings}>
            {ALLOC_STATUS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Start Date *</span>
          <input type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} disabled={!!warnings} />
        </label>
        <label>
          <span>End Date * {!demand.endDate && <em className="muted">(Demand ไม่ได้ระบุวันสิ้นสุด)</em>}</span>
          <input type="date" value={f.endDate} onChange={(e) => set('endDate', e.target.value)} disabled={!!warnings} />
        </label>
        <label className="span2">
          <span>งานที่รับผิดชอบ</span>
          <input value={f.task} placeholder={line.levelSkill ? `ว่าง = ใช้ "${line.levelSkill}"` : ''} onChange={(e) => set('task', e.target.value)} disabled={!!warnings} />
        </label>
        <label className="span2">
          <span>หมายเหตุ / Deliverable</span>
          <input value={f.note} onChange={(e) => set('note', e.target.value)} disabled={!!warnings} />
        </label>
      </div>
      {err && <p className="error">{err}</p>}
      {warnings && (
        <p className="warn">
          สร้าง Allocation แล้ว แต่มีคำเตือน:
          <br />
          {warnings.join(' • ')}
        </p>
      )}
      <div className="actions">
        <span style={{ flex: 1 }} />
        {warnings ? (
          <button onClick={props.onClose}>ปิด</button>
        ) : (
          <>
            <button onClick={props.onClose}>ยกเลิก</button>
            <button className="primary" disabled={busy} onClick={submit}>
              Assign
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}
