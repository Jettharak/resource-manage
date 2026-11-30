import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createApi } from '../core/index.js'
import { API_METHODS as METHODS } from '../core/methods.js'


function backupDb(dbFile: string) {
  if (!existsSync(dbFile)) return
  const dir = join(app.getPath('userData'), 'backups')
  mkdirSync(dir, { recursive: true })
  const day = new Date().toISOString().slice(0, 10)
  const target = join(dir, `app-${day}.db`)
  if (!existsSync(target)) copyFileSync(dbFile, target)
  // เก็บ 30 วันล่าสุด
  readdirSync(dir).filter((f) => f.startsWith('app-')).sort().slice(0, -30).forEach((f) => rmSync(join(dir, f)))
}

app.whenReady().then(() => {
  const dbFile = join(app.getPath('userData'), 'app.db')
  backupDb(dbFile) // สำเนารายวันก่อนเปิด DB
  const api = createApi(dbFile)

  for (const m of METHODS) {
    ipcMain.handle(`api:${m}`, (_e, ...args: unknown[]) => (api[m] as (...a: unknown[]) => unknown)(...args))
  }

  // import/export ใช้ native dialog ฝั่ง main (renderer ไม่ต้องแตะไฟล์ระบบ)
  ipcMain.handle('api:importXlsx', async () => {
    const r = await dialog.showOpenDialog({ filters: [{ name: 'Excel', extensions: ['xlsx'] }], properties: ['openFile'] })
    if (r.canceled || !r.filePaths[0]) return null
    return api.importXlsx(new Uint8Array(readFileSync(r.filePaths[0])))
  })
  ipcMain.handle('api:exportXlsx', async () => {
    const r = await dialog.showSaveDialog({ defaultPath: 'resource-planning.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (r.canceled || !r.filePath) return false
    writeFileSync(r.filePath, await api.exportXlsx())
    return true
  })

  const win = new BrowserWindow({
    width: 1360, height: 860,
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  win.webContents.setWindowOpenHandler(({ url }) => (shell.openExternal(url), { action: 'deny' }))
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
})

app.on('window-all-closed', () => app.quit())
