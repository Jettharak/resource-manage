/** รายชื่อ method ของ PlanningApi ที่เรียกผ่าน IPC/HTTP (import/export แยกจัดการเพราะเป็นไฟล์) */
export const API_METHODS = [
  'dashboard', 'dashboardCharts', 'teams', 'listTeams', 'saveTeam', 'deleteTeam',
  'listResources', 'saveResource', 'deleteResource',
  'listAllocations', 'saveAllocation', 'deleteAllocation',
  'listDemands', 'getDemand', 'saveDemand', 'deleteDemand', 'assignDemand',
] as const
