import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Request, Response } from 'express'
import type { Group, Session, User } from '../shared.js'
import { ApiError, type Database } from './database.js'

export const DAY = 86_400_000
export const token = () => randomBytes(32).toString('base64url')
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')

const sessionLife = 30 * DAY
const scryptParams = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
let activeHashes = 0

async function derive(password: string, salt: string) {
  // Bound peak memory even if a burst comes from many IP addresses.
  if (activeHashes >= 3) throw new ApiError(429, 'Сервис занят. Повторите через несколько секунд.')
  activeHashes++
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 64, scryptParams, (err, key) => err ? reject(err) : resolve(key))
    })
  } finally {
    activeHashes--
  }
}

export async function register(db: Database, name: string, email: string, password: string) {
  const salt = randomBytes(16).toString('hex')
  const hash = (await derive(password, salt)).toString('hex')
  const result = db.run(
    'INSERT INTO users (name, email, passwordHash) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING',
    name, email, `${salt}:${hash}`
  )
  if (!result.changes) throw new ApiError(409, 'Этот адрес уже зарегистрирован. Войдите в аккаунт.')
  return Number(result.lastInsertRowid)
}

export async function login(db: Database, email: string, password: string) {
  const user = db.one<{ id: number; passwordHash: string }>('SELECT id, passwordHash FROM users WHERE email = ?', email)
  // Unknown accounts incur the same scrypt cost as known accounts.
  const [salt, hash] = user?.passwordHash.split(':') ?? ['', '']
  const actual = await derive(password, salt ?? '')
  if (!user || !timingSafeEqual(actual, Buffer.from(hash ?? '', 'hex'))) {
    throw new ApiError(401, 'Неверная почта или пароль.')
  }
  return user.id
}

export function sessions(db: Database, secure: boolean) {
  const cookie = secure ? '__Host-dolya' : 'dolya'
  const options = { httpOnly: true, sameSite: 'lax', secure, path: '/' } as const

  function cookieHash(req: Request) {
    const prefix = cookie + '='
    const value = req.headers.cookie?.split(';').map(item => item.trim())
      .find(item => item.startsWith(prefix))?.slice(prefix.length)
    return value ? digest(value) : ''
  }

  function getUser(req: Request): User | null {
    const row = db.one<Omit<User, 'demo'>>(`
      SELECT u.id, u.name, u.email FROM users u JOIN sessions s ON s.userId = u.id
      WHERE s.digest = ? AND s.expiresAt > ?
    `, cookieHash(req), Date.now())
    return row ? { ...row, demo: row.email === null } : null
  }

  function current(user: User | null): Session {
    const groups = user ? db.all<Group>(`
      SELECT g.id, g.name, g.ownerId FROM groups g JOIN members m ON g.id = m.groupId
      WHERE m.userId = ? ORDER BY g.id DESC
    `, user.id) : []
    return { user, groups }
  }

  function start(req: Request, res: Response, id: number) {
    const secret = token()
    const now = Date.now()
    const user = db.one<Omit<User, 'demo'>>('SELECT id, name, email FROM users WHERE id = ?', id)!
    db.transaction(() => {
      db.run('DELETE FROM sessions WHERE digest = ? OR expiresAt <= ?', cookieHash(req), now)
      db.run('INSERT INTO sessions (digest, userId, expiresAt) VALUES (?, ?, ?)', digest(secret), id, now + sessionLife)
    })
    res.cookie(cookie, secret, { ...options, maxAge: sessionLife })
    res.json(current({ ...user, demo: user.email === null }))
  }

  function end(req: Request, res: Response) {
    db.run('DELETE FROM sessions WHERE digest = ?', cookieHash(req))
    res.clearCookie(cookie, options).json({})
  }
  return { getUser, current, start, end }
}
