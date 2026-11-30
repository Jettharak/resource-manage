import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApi } from '../core/index.js'
import { API_METHODS } from '../core/methods.js'

const here = dirname(fileURLToPath(import.meta.url))
const dbFile = resolve(process.env.DB_FILE ?? 'data/app.db')
mkdirSync(dirname(dbFile), { recursive: true })
const api = createApi(dbFile)

// ยังไม่มี auth → bind เฉพาะ localhost โดยดีฟอลต์ (ตั้ง HOST=0.0.0.0 เองเมื่อพร้อมเพิ่ม auth)
const host = process.env.HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? 3000)

const app = Fastify({ logger: true, bodyLimit: 50 * 1024 * 1024 })
app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))

// RPC แบบเดียวกับ IPC: POST /api/<method> body = [arg1, arg2, ...]
const rpc = API_METHODS

for (const m of rpc) {
  app.post(`/api/${m}`, async (req) => {
    const args = Array.isArray(req.body) ? req.body : []
    return { data: await (api[m] as (...a: unknown[]) => Promise<unknown>)(...args) ?? null }
  })
}
app.post('/api/importXlsx', async (req) => ({ data: await api.importXlsx(new Uint8Array(req.body as Buffer)) }))
app.get('/api/exportXlsx', async (_req, reply) => {
  const bytes = await api.exportXlsx()
  return reply
    .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .header('content-disposition', 'attachment; filename="resource-planning.xlsx"')
    .send(Buffer.from(bytes))
})

app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
  const issues = (err as any).issues
  const message = issues ? issues.map((i: any) => `${i.path.join('.')}: ${i.message}`).join('; ') : err.message
  reply.status(err.statusCode ?? 400).send({ error: message })
})

const dist = resolve(here, '../../dist-web')
if (existsSync(dist)) await app.register(fastifyStatic, { root: dist })

await app.listen({ host, port })
