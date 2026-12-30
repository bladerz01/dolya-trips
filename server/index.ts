import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'

process.umask(0o077)
const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST ?? '127.0.0.1'
const origin = process.env.APP_ORIGIN ?? `http://localhost:${port}`
const { app, close } = createApp({
  dbPath: process.env.DB_PATH ?? './data/dolya.sqlite',
  staticDir: fileURLToPath(new URL('../client/', import.meta.url)),
  origin,
  trustProxy: process.env.TRUST_PROXY === '1'
})
const server = app.listen(port, host, () => console.log(`Доля · ${origin}`))
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(close))
}
