import { openDb } from './db.js'
import { Repo } from './repo.js'
import { exportXlsx, importXlsx } from './xlsx.js'
import type { PlanningApi } from './types.js'

export * from './types.js'
export { openDb, Repo, importXlsx, exportXlsx }

/** สร้าง PlanningApi เต็มรูปแบบจากไฟล์ DB — ใช้ร่วมกันทั้ง Electron main และ Fastify */
export function createApi(dbFile: string): PlanningApi {
  const repo = new Repo(openDb(dbFile))
  return {
    dashboard: (a) => repo.dashboard(a),
    dashboardCharts: (o) => repo.dashboardCharts(o),
    teams: () => repo.teams(),
    listTeams: () => repo.listTeams(),
    saveTeam: (i, o) => repo.saveTeam(i, o),
    deleteTeam: (n) => repo.deleteTeam(n),
    listResources: (q) => repo.listResources(q),
    saveResource: (i) => repo.saveResource(i),
    deleteResource: (id) => repo.deleteResource(id),
    listAllocations: (q) => repo.listAllocations(q),
    saveAllocation: (i, id) => repo.saveAllocation(i, id),
    deleteAllocation: (id) => repo.deleteAllocation(id),
    listDemands: (q) => repo.listDemands(q),
    getDemand: (id) => repo.getDemand(id),
    saveDemand: (i, id) => repo.saveDemand(i, id),
    assignDemand: (l, i) => repo.assignDemand(l, i),
    deleteDemand: (id) => repo.deleteDemand(id),
    importXlsx: (d) => importXlsx(repo, d),
    exportXlsx: () => exportXlsx(repo),
  }
}
