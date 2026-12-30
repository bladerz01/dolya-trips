import { resolve } from 'node:path'
import express, { type ErrorRequestHandler, type Request, type RequestHandler } from 'express'
import { z } from 'zod'
import { categories } from '../shared.js'
import { login, register, sessions } from './auth.js'
import { Database, ApiError } from './database.js'
import { addExpense, addPayment, createDemo, createGroup, detail, groupFor, invite, join, MAX_MEMBERS } from './groups.js'

const label = (length: number) => z.string().trim().min(1).max(length).regex(/^[^\p{Cc}\p{Cf}]+$/u)
const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()), password: z.string().min(8).max(128)
})
const registration = credentials.extend({ name: label(40) })
const groupInput = z.strictObject({ name: label(60) })
const inviteInput = z.strictObject({ token: z.string().regex(/^[\w-]{43}$/) })
const id = z.int().positive()
const amount = z.int().positive().max(9_999_999_999)
const expense = z.strictObject({
  requestId: z.uuid(), title: label(80), category: z.enum(categories), payerId: id, amount,
  participants: z.array(id).min(1).max(MAX_MEMBERS),
  manual: z.array(z.strictObject({ userId: id, amount })).min(1).max(MAX_MEMBERS).optional()
})
const payment = z.strictObject({ requestId: z.uuid(), fromId: id, toId: id, amount: z.int().positive() })

function rateLimit(max: number, time: number): RequestHandler {
  const counts = new Map<string, { hits: number; until: number }>()
  let sweepAt = 0
  return (req, res, next) => {
    const now = Date.now()
    if (now >= sweepAt) {
      for (const [ip, record] of counts) if (record.until <= now) counts.delete(ip)
      sweepAt = now + 60_000
    }
    const ip = req.ip ?? 'unknown'
    let bucket = counts.get(ip)
    if (!bucket || bucket.until <= now) {
      if (counts.size >= 50_000) throw new ApiError(429, 'Повторите запрос позже.')
      bucket = { hits: 0, until: now + time }
      counts.set(ip, bucket)
    }
    if (++bucket.hits > max) {
      res.set('Retry-After', String(Math.ceil((bucket.until - now) / 1000)))
      throw new ApiError(429, 'Слишком много запросов. Попробуйте позже.')
    }
    next()
  }
}

const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ApiError) res.status(error.status).json({ error: error.message })
  else if (error instanceof z.ZodError) res.status(400).json({ error: 'Проверьте формат и длину полей.' })
  else if (error.status >= 400 && error.status < 500) res.status(error.status).json({ error: 'Некорректный запрос.' })
  else {
    console.error('Request failed', error.code ?? error.name)
    res.status(500).json({ error: 'Не удалось обработать запрос. Попробуйте позже.' })
  }
}

type Options = { dbPath: string; origin: string; staticDir?: string; trustProxy?: boolean }

export function createApp({ dbPath, origin, staticDir, trustProxy }: Options) {
  const url = new URL(origin)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid APP_ORIGIN')
  const db = new Database(dbPath)
  const auth = sessions(db, url.protocol === 'https:')
  const app = express()
  app.disable('x-powered-by')
  if (trustProxy) app.set('trust proxy', 1)
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
    })
    if (url.protocol === 'https:') res.set('Strict-Transport-Security', 'max-age=31536000')
    next()
  })

  const api = express.Router()
  app.use('/api', api)
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (req.method === 'POST') {
      if (req.get('origin') !== url.origin) throw new ApiError(403, 'Запрос с другого сайта запрещён.')
      if (!req.is('application/json')) throw new ApiError(415, 'Ожидается запрос в формате JSON.')
    }
    next()
  })
  api.get('/health', (_req, res) => res.json({ ok: Boolean(db.one('SELECT 1')) }))
  api.use(rateLimit(240, 60_000))
  api.use(express.json({ limit: '16kb', inflate: false }))

  const authLimit = rateLimit(25, 10 * 60_000)
  api.get('/session', (req, res) => res.json(auth.current(auth.getUser(req))))
  api.post('/register', authLimit, async (req, res) => {
    const { name, email, password } = registration.parse(req.body)
    auth.start(req, res, await register(db, name, email, password))
  })
  api.post('/login', authLimit, async (req, res) => {
    const { email, password } = credentials.parse(req.body)
    auth.start(req, res, await login(db, email, password))
  })
  api.post('/demo', rateLimit(20, 10 * 60_000), (req, res) => {
    auth.start(req, res, db.transaction(() => createDemo(db)))
  })
  api.post('/logout', auth.end)

  function authorized(action: (req: Request, userId: number) => unknown): RequestHandler {
    return (req, res) => {
      const user = auth.getUser(req)
      if (!user) throw new ApiError(401, 'Войдите в аккаунт.')
      res.json(db.transaction(() => action(req, user.id), req.method === 'POST'))
    }
  }
  api.post('/groups', authorized((req, userId) => createGroup(db, userId, groupInput.parse(req.body).name)))
  api.post('/join', authorized((req, userId) => join(db, userId, inviteInput.parse(req.body).token)))
  api.get('/groups/:id', authorized((req, userId) => detail(db, groupFor(db, userId, id.parse(Number(req.params.id))))))
  api.post('/groups/:id/invite', authorized((req, userId) => {
    const group = groupFor(db, userId, id.parse(Number(req.params.id)))
    return invite(db, group, userId)
  }))
  api.post('/groups/:id/expenses', authorized((req, userId) => {
    const group = groupFor(db, userId, id.parse(Number(req.params.id)))
    addExpense(db, group, userId, expense.parse(req.body))
    return detail(db, group)
  }))
  api.post('/groups/:id/payments', authorized((req, userId) => {
    const group = groupFor(db, userId, id.parse(Number(req.params.id)))
    addPayment(db, group, userId, payment.parse(req.body))
    return detail(db, group)
  }))
  api.use((_req, res) => res.status(404).json({ error: 'Адрес не найден.' }))

  if (staticDir) {
    app.use(express.static(staticDir))
    app.get('/{*path}', (_req, res) => res.sendFile(resolve(staticDir, 'index.html')))
  }
  app.use(handleError)
  return { app, close: () => db.close() }
}
