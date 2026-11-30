import { API_METHODS } from '../../core/methods'
import type { ImportSummary, PlanningApi } from '../../core/types'

/** ฝั่ง UI ใช้ interface เดียวกันทั้ง Electron และ Web; import/export ต่างกันที่วิธีเลือกไฟล์ */
export type ClientApi = Omit<PlanningApi, 'importXlsx' | 'exportXlsx'> & {
  importXlsx(): Promise<ImportSummary | null>
  exportXlsx(): Promise<boolean>
}

const METHODS = API_METHODS

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? res.statusText)
  return res
    .clone()
    .json()
    .then((j) => j.data as T)
}

function webApi(): ClientApi {
  const api: Record<string, unknown> = {}
  for (const m of METHODS)
    api[m] = (...args: unknown[]) =>
      http(`/api/${m}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) })

  api.importXlsx = () =>
    new Promise<ImportSummary | null>((resolve, reject) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = '.xlsx'
      input.onchange = async () => {
        const f = input.files?.[0]
        if (!f) return resolve(null)
        http<ImportSummary>('/api/importXlsx', {
          method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: await f.arrayBuffer(),
        }).then(resolve, reject)
      }
      input.click()
    })
  api.exportXlsx = async () => {
    const res = await fetch('/api/exportXlsx')
    if (!res.ok) throw new Error(res.statusText)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(await res.blob())
    a.download = 'resource-planning.xlsx'
    a.click()
    URL.revokeObjectURL(a.href)
    return true
  }
  return api as ClientApi
}

declare global {
  interface Window {
    planning?: ClientApi
  }
}

export const api: ClientApi = window.planning ?? webApi()
export const isElectron = !!window.planning
