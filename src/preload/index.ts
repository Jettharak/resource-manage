import { contextBridge, ipcRenderer } from 'electron'

import { API_METHODS } from '../core/methods'

const methods = [...API_METHODS, 'importXlsx', 'exportXlsx']

// เปิดเฉพาะ method ที่กำหนด ไม่เปิด ipcRenderer ทั้งตัว
contextBridge.exposeInMainWorld(
  'planning',
  Object.fromEntries(methods.map((m) => [m, (...args: unknown[]) => ipcRenderer.invoke(`api:${m}`, ...args)])),
)
