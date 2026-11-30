import { z } from 'zod'

export const ROLES = ['Dev', 'SA', 'BA'] as const
export const ALLOC_STATUS = ['Active', 'Planned', 'Completed', 'On Hold', 'Cancelled'] as const
export const DEMAND_STATUS = ['New', 'Reviewing', 'Partially Filled', 'Filled', 'Rejected', 'Cancelled'] as const
export const PRIORITIES = ['High', 'Medium', 'Low'] as const
export const EMP_STATUS = ['Active', 'Inactive'] as const

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'รูปแบบวันที่ต้องเป็น YYYY-MM-DD')
const optDate = isoDate.nullable().optional()

export const ResourceInput = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.enum(ROLES),
  position: z.string().default(''),
  level: z.string().default(''),
  skill: z.string().default(''),
  status: z.enum(EMP_STATUS).default('Active'),
  startDate: optDate,
  note: z.string().default(''),
})
export type ResourceInput = z.infer<typeof ResourceInput>

export const AllocationInput = z
  .object({
    resourceId: z.string().min(1),
    project: z.string().min(1),
    team: z.string().default(''),
    task: z.string().default(''),
    pct: z.number().gt(0).max(1),
    startDate: isoDate,
    endDate: isoDate,
    status: z.enum(ALLOC_STATUS).default('Active'),
    note: z.string().default(''),
    /** ผูกกับ Role ของ Demand (null = ยกเลิกการผูก; ไม่ส่ง = คงค่าเดิม) */
    demandLineId: z.number().int().positive().nullable().optional(),
  })
  .refine((v) => v.endDate >= v.startDate, { message: 'End Date ต้องไม่น้อยกว่า Start Date', path: ['endDate'] })
export type AllocationInput = z.infer<typeof AllocationInput>

/** Demand 1 ใบมีได้หลาย Role แต่ละ Role ระบุจำนวนคนและ Level/Skill */
export const DemandLineInput = z.object({
  id: z.number().int().optional(), // มี id = Role เดิมที่มีอยู่แล้ว
  role: z.enum(ROLES),
  headcount: z.number().int().min(1).max(999).default(1),
  levelSkill: z.string().default(''),
})
export type DemandLineInput = z.infer<typeof DemandLineInput>

export const DemandInput = z
  .object({
    requestedOn: optDate,
    team: z.string().default(''),
    project: z.string().min(1),
    startDate: optDate,
    endDate: optDate,
    priority: z.enum(PRIORITIES).default('Medium'),
    status: z.enum(DEMAND_STATUS).default('New'),
    lines: z.array(DemandLineInput).min(1, 'ต้องมีอย่างน้อย 1 Role'),
  })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { message: 'วันที่สิ้นสุดต้องไม่น้อยกว่าวันที่เริ่ม', path: ['endDate'] })
export type DemandInput = z.infer<typeof DemandInput>

/** Assign คนเข้า Role ของ Demand → สร้าง Allocation (Project/ทีม มาจาก Demand) */
export const AssignInput = z
  .object({
    resourceId: z.string().min(1),
    pct: z.number().gt(0).max(1),
    startDate: isoDate,
    endDate: isoDate,
    status: z.enum(ALLOC_STATUS).default('Active'),
    task: z.string().default(''),
    note: z.string().default(''),
  })
  .refine((v) => v.endDate >= v.startDate, { message: 'End Date ต้องไม่น้อยกว่า Start Date', path: ['endDate'] })
export type AssignInput = z.infer<typeof AssignInput>

export const TeamInput = z.object({ name: z.string().trim().min(1, 'ชื่อทีมว่าง'), note: z.string().default('') })
export type TeamInput = z.infer<typeof TeamInput>
export type Team = TeamInput & { allocations: number; demands: number }

export type Resource = ResourceInput & { utilization: number; available: number; resourceStatus: ResourceStatus }
export type Allocation = AllocationInput & {
  id: number; code: string; resourceName: string; role: string
  /** ถ้าสร้างจากการ Assign ใน Demand */
  demandId: number | null; demandCode: string | null; demandLineId: number | null
}
/** assigned = จำนวน allocation ที่ผูกกับ Role นี้ (ไม่นับ Cancelled) */
export type DemandLine = { id: number; role: string; headcount: number; levelSkill: string; assigned: number }
export type Demand = Omit<DemandInput, 'lines'> & { id: number; code: string; lines: DemandLine[] }
export type ResourceStatus = 'Inactive' | 'Fully Allocated' | 'Available' | 'Unassigned'

export interface DashboardData {
  asOf: string
  activeResources: number
  fullyAllocated: number
  withCapacity: number
  availableFte: number
  byRole: { role: string; headcount: number; allocatedFte: number; availableFte: number; availablePeople: number }[]
  availableList: Resource[]
}

export interface ChartOptions {
  asOf?: string
  /** ช่วงพยากรณ์ Capacity (เดือน) */
  months?: 3 | 6 | 12
  /** นับ Allocation สถานะ Planned ในการพยากรณ์ด้วย */
  includePlanned?: boolean
}
export interface DashboardCharts {
  asOf: string
  /** Available FTE ต่อ Role รายสัปดาห์ เริ่มที่ asOf */
  forecast: { dates: string[]; roles: { role: string; available: number[] }[] }
  /** ต้องการ = จำนวนที่ยังขาด (ที่ขอ − ที่ assign แล้ว) ของ Demand ที่ยังเปิด (New/Reviewing/Partially Filled); available = Available FTE ณ asOf */
  demandVsCapacity: { role: string; requested: number; available: number }[]
  utilization: { id: string; name: string; role: string; utilization: number }[]
  byTeam: { name: string; fte: number }[]
  byProject: { name: string; fte: number }[]
  endingSoon: { resourceId: string; resourceName: string; project: string; team: string; pct: number; endDate: string; daysLeft: number }[]
}

export interface ListQuery {
  q?: string
  /** ตัวกรองละเอียด key → ค่า (key ที่ใช้ได้ดูใน repo.ts; ค่าว่างถูกข้าม) */
  filters?: Record<string, string>
  limit?: number
  offset?: number
  asOf?: string
}
export interface Page<T> {
  rows: T[]
  total: number
}

export interface ImportSummary {
  teams: number
  resources: number
  allocations: number
  demands: number
}

/** สัญญา API เดียวกันที่ Electron (IPC) และ Web (Fastify/HTTP) ต้อง implement */
export interface PlanningApi {
  dashboard(asOf?: string): Promise<DashboardData>
  dashboardCharts(opts?: ChartOptions): Promise<DashboardCharts>
  teams(): Promise<string[]>
  listTeams(): Promise<Team[]>
  /** oldName ระบุเมื่อแก้ไข (เปลี่ยนชื่อจะอัปเดต Allocation/Demand ให้ด้วย) */
  saveTeam(input: TeamInput, oldName?: string): Promise<void>
  deleteTeam(name: string): Promise<void>
  listResources(q?: ListQuery): Promise<Page<Resource>>
  saveResource(input: ResourceInput): Promise<void>
  deleteResource(id: string): Promise<void>
  listAllocations(q?: ListQuery): Promise<Page<Allocation>>
  saveAllocation(input: AllocationInput, id?: number): Promise<{ id: number; warnings: string[] }>
  deleteAllocation(id: number): Promise<void>
  listDemands(q?: ListQuery): Promise<Page<Demand>>
  getDemand(id: number): Promise<Demand>
  saveDemand(input: DemandInput, id?: number): Promise<Demand>
  deleteDemand(id: number): Promise<void>
  /** Assign คนเข้า Role ของ Demand → สร้าง Allocation ที่ผูกกับ Role นั้น และอัปเดตสถานะ Demand */
  assignDemand(lineId: number, input: AssignInput): Promise<{ allocationId: number; warnings: string[]; demand: Demand }>
  /** bytes ของไฟล์ .xlsx */
  importXlsx(data: Uint8Array): Promise<ImportSummary>
  exportXlsx(): Promise<Uint8Array>
}
