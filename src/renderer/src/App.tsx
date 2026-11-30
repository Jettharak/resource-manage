import { useState } from 'react'
import { api } from './api'
import { Allocations, Dashboard, Demands, Resources, Teams } from './pages'

const TABS = {
  Dashboard: Dashboard,
  'Team Master': Teams,
  'Resource Master': Resources,
  Allocation: Allocations,
  Demand: Demands,
} as const
type Tab = keyof typeof TABS

export default function App() {
  const [tab, setTab] = useState<Tab>('Dashboard')
  const [msg, setMsg] = useState<string>()
  const [epoch, setEpoch] = useState(0) // เปลี่ยนค่าเพื่อ remount หน้าหลัง import
  const Page = TABS[tab]

  const run = async (fn: () => Promise<string | void>) => {
    try {
      const m = await fn()
      if (m) setMsg(m)
    } catch (e: any) {
      setMsg(`ผิดพลาด: ${e.message ?? e}`)
    }
  }

  return (
    <div className="app">
      <header>
        <h1>Resource Planning</h1>
        <nav>
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
        <span style={{ flex: 1 }} />
        <button
          onClick={() =>
            run(async () => {
              if (!confirm('นำเข้าจาก Excel จะแทนที่ข้อมูลทั้งหมดที่มีอยู่ ดำเนินการต่อ?')) return
              const s = await api.importXlsx()
              if (!s) return
              setEpoch((e) => e + 1)
              return `นำเข้าแล้ว: ${s.resources} คน, ${s.allocations} allocation, ${s.demands} demand, ${s.teams} ทีม`
            })
          }
        >
          Import Excel
        </button>
        <button onClick={() => run(async () => ((await api.exportXlsx()) ? 'ส่งออกแล้ว' : undefined))}>Export Excel</button>
      </header>
      {msg && (
        <div className="toast" onClick={() => setMsg(undefined)}>
          {msg}
        </div>
      )}
      <main>
        <Page key={`${tab}-${epoch}`} />
      </main>
    </div>
  )
}
