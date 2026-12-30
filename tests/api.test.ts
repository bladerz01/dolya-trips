import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import type { Detail, Group, Session } from '../shared.js'
import { createApp } from '../server/app.js'

const origin = 'https://dolya.example'
const post = (value: unknown = {}) => ({
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(value)
})

async function fixture(t: TestContext, dbPath = ':memory:') {
  const { app, close } = createApp({ dbPath, origin })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}/api`
  let closed = false
  async function stop() {
    if (closed) return
    await new Promise<void>(resolve => server.close(() => resolve()))
    close()
    closed = true
  }
  t.after(stop)

  function client(cookie = '') {
    async function request(path: string, options: RequestInit = {}) {
      const headers = new Headers(options.headers)
      if (cookie) headers.set('cookie', cookie)
      const response = await fetch(url + path, { ...options, headers })
      const setCookie = response.headers.get('set-cookie')
      if (setCookie) cookie = setCookie.split(';')[0]
      return response
    }
    async function api<T = unknown>(path: string, body?: unknown, status = 200): Promise<T> {
      const res = await request(path, body === undefined ? {} : post(body))
      const result = await res.json()
      assert.equal(res.status, status, `${path}: ${JSON.stringify(result)}`)
      if (status >= 400) assert.deepEqual(Object.keys(result), ['error'])
      return result as T
    }
    return { api, request, cookie: () => cookie }
  }

  return { stop, client }
}

test('Минск: личная копия, частичный платёж, конкурентные запросы и неизменная сумма расходов', async t => {
  const { client } = await fixture(t)
  const owner = client()
  const { api } = owner
  const { groups, user } = await api<Session>('/demo', {})
  assert.equal(user?.name, 'Дима')
  assert.equal(groups[0].name, 'Минск')
  const path = '/groups/' + groups[0].id
  const first = await api<Detail>(path)
  assert.equal(first.expenses.length, 3)
  assert.equal(first.ledger.total, 1_350_000)
  assert.deepEqual(first.ledger.categories.map(c => c.amount), [600_000, 600_000, 150_000])
  const petya = first.members.find(m => m.name === 'Петя')!
  const sasha = first.members.find(m => m.name === 'Саша')!
  assert.equal(first.ledger.balances.find(b => b.userId === sasha.id)?.net, 0)
  const due = { fromId: user!.id, toId: petya.id, amount: 200_000 }
  assert.deepEqual(first.ledger.transfers, [due])
  const stranger = client()
  const other = await stranger.api<Session>('/demo', {})
  assert.notEqual(other.groups[0].id, groups[0].id)
  await stranger.api(path, undefined, 404)

  const pay = path + '/payments'
  const part = { ...due, requestId: randomUUID(), amount: 10_000 }
  await api(pay, { ...part, fromId: sasha.id }, 403)
  await api(pay, { ...part, amount: 200_001 }, 409)
  await api(pay, { ...part, toId: other.user!.id }, 409)
  await api(pay, { ...part, amount: 0 }, 400)
  const partial = await api<Detail>(pay, part)
  assert.deepEqual(partial.ledger.transfers, [{ ...due, amount: 190_000 }])
  assert.deepEqual(await api(pay, part), partial)
  await api(pay, { ...part, amount: 1 }, 409)

  // Different tabs both see the same suggestion. Only one can record it.
  const responses = await Promise.all([1, 2].map(() => apiRequest({ ...due, requestId: randomUUID(), amount: 190_000 })))
  async function apiRequest(input: unknown) {
    const response = await owner.request(pay, post(input))
    await response.json()
    return response.status
  }
  assert.deepEqual(responses.sort(), [200, 409])
  const settled = await api<Detail>(path)
  assert.deepEqual(settled.ledger.transfers, [])
  assert(settled.ledger.balances.every(b => b.net === 0))
  assert.equal(settled.payments.length, 2)
  assert.equal(settled.ledger.total, 1_350_000)
  assert.deepEqual(settled.expenses, first.expenses)
})

test('Доступ к группам, выпуск и замена ссылок, запись расхода за другого, выход и повторный вход', async t => {
  const { client } = await fixture(t)
  const owner = client()
  const guest = client()
  const visitor = client()
  const password = randomUUID()
  const auth = { email: 'Sasha@example.org', password }
  const { user } = await owner.api<Session>('/register', { ...auth, name: 'Саша' })
  assert.equal(user?.email, 'sasha@example.org')
  assert.equal(user?.demo, false)
  const group = await owner.api<Group>('/groups', { name: 'Казань' })
  const path = '/groups/' + group.id
  await owner.api('/groups', { name: 'Санкт-Петербург' })
  assert.equal((await owner.api<Session>('/session')).groups.length, 2)
  await guest.api(path, undefined, 401)
  await guest.api(path + '/expenses', {}, 401)
  await guest.api('/join', {}, 401)
  const guestSession = await guest.api<Session>('/register', { name: 'Маша', email: 'guest@example.org', password })
  const guestId = guestSession.user!.id
  await guest.api(path, undefined, 404)
  await guest.api(path + '/invite', {}, 404)
  await guest.api(path + '/expenses', {}, 404)
  await guest.api(path + '/payments', {}, 404)
  const oldInvite = await owner.api(path + '/invite', {})
  const invite = await owner.api(path + '/invite', {})
  await guest.api('/join', oldInvite, 404)
  assert.deepEqual(await guest.api('/join', invite), group)
  assert.deepEqual(await guest.api('/join', invite), group)
  assert.deepEqual((await guest.api<Session>('/session')).groups, [group])
  await guest.api(path + '/invite', {}, 403)
  const detail = await guest.api<Detail>(path)
  assert.deepEqual(detail.members, [{ id: user!.id, name: 'Саша' }, { id: guestId, name: 'Маша' }])
  assert(!JSON.stringify(detail).includes('example.org'))

  const record = {
    requestId: randomUUID(), title: 'Кофе', category: 'Еда', amount: 501, payerId: user!.id,
    participants: [guestId, user!.id]
  }
  const updated = await guest.api<Detail>(path + '/expenses', record)
  assert.equal(updated.expenses[0].createdBy, guestId)
  assert.deepEqual(updated.expenses[0].shares, [{ userId: user!.id, amount: 251 }, { userId: guestId, amount: 250 }])
  assert.deepEqual(await guest.api(path + '/expenses', record), updated)
  await guest.api(path + '/expenses', { ...record, title: 'Другое' }, 409)
  const transfer = { ...updated.ledger.transfers[0], requestId: randomUUID() }
  await owner.api(path + '/payments', transfer, 403)
  await guest.api(path + '/payments', transfer)
  const savedCookie = owner.cookie()
  await owner.api('/logout', {})
  await client(savedCookie).api(path, undefined, 401)
  await owner.api(path, undefined, 401)
  await owner.api('/login', { ...auth, password: randomUUID() }, 401)
  await visitor.api('/login', { ...auth, email: 'absent@example.org' }, 401)
  await visitor.api('/register', { ...auth, email: 'sasha@example.org', name: 'Другой' }, 409)
  const again = await owner.api<Session>('/login', auth)
  assert.notEqual(owner.cookie(), savedCookie)
  assert.deepEqual(again.user, user)
  assert.equal((await owner.api<Detail>(path)).payments.length, 1)
})

test('Отклонение чужих ID и неверных долей атомарно, безопасные копейки и крупный возврат', async t => {
  const { client } = await fixture(t)
  const { api } = client()
  const session = await api<Session>('/demo', {})
  const other = await client().api<Session>('/demo', {})
  const path = '/groups/' + session.groups[0].id
  const initial = await api<Detail>(path)
  const [a, b, c] = initial.members.map(m => m.id)
  const x = other.user!.id
  const record = {
    title: 'Тест', category: 'Другое', amount: 100, payerId: a, participants: [a, b], requestId: randomUUID()
  }
  const invalid = [
    { amount: 0 }, { amount: -1 }, { amount: 0.5 }, { amount: 10_000_000_000 }, { amount: '100' },
    { payerId: x }, { participants: [a, x] }, { participants: [] }, { participants: [a, a] }, { title: '  ' },
    { category: 'Неизвестно' }, { createdBy: a }, { requestId: '' },
    { manual: [{ userId: a, amount: 50 }, { userId: x, amount: 50 }] },
    { manual: [{ userId: a, amount: 50 }, { userId: b, amount: 49 }] }
  ]
  for (const patch of invalid) await api(path + '/expenses', { ...record, ...patch }, 400)
  assert.deepEqual(await api(path), initial)
  const penny = await api<Detail>(path + '/expenses', { ...record, amount: 1, participants: [c, b, a] })
  assert.deepEqual(penny.expenses[0].shares.map(s => s.amount), [1, 0, 0])
  for (let i = 0; i < 2; i++) {
    await api(path + '/expenses', { ...record, requestId: randomUUID(), amount: 9_999_999_999, payerId: b, participants: [c] })
  }
  const high = await api<Detail>(path)
  assert.equal(high.ledger.transfers[0].amount, 20_000_199_998)
  const settled = await api<Detail>(path + '/payments', { ...high.ledger.transfers[0], requestId: randomUUID() })
  assert.deepEqual(settled.ledger.transfers, [])
})

test('Файл SQLite переживает перезапуск, хранит хеши, отзывает истёкшие ссылки и сессии', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'dolya-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const path = join(temp, 'database', 'dolya.sqlite')
  const first = await fixture(t, path)
  const owner = first.client()
  const password = randomUUID()
  await owner.api('/register', { name: 'Ева', email: 'eve@example.org', password })
  const group = await owner.api<Group>('/groups', { name: 'Поездка' })
  const route = '/groups/' + group.id
  const invite = await owner.api<{ token: string }>(route + '/invite', {})
  const recorded = await owner.api<Detail>(route + '/expenses', {
    title: 'Такси', category: 'Транспорт', amount: 500, participants: [group.ownerId], payerId: group.ownerId,
    requestId: randomUUID()
  })
  const cookie = owner.cookie()
  await first.stop()
  const db = new DatabaseSync(path)
  try {
    const stored = db.prepare('SELECT passwordHash, digest, inviteDigest FROM users, sessions, groups').get()!
    assert(!String(stored.passwordHash).includes(password))
    assert.notEqual(stored.digest, cookie.split('=')[1])
    assert.notEqual(stored.inviteDigest, invite.token)
    db.exec('UPDATE groups SET inviteExpiry = 0')
  } finally {
    db.close()
  }
  const second = await fixture(t, path)
  const client = second.client(cookie)
  assert.equal(recorded.inviteActive, true)
  assert.deepEqual(await client.api(route), { ...recorded, inviteActive: false })
  await client.api('/join', invite, 404)
  const edit = new DatabaseSync(path)
  edit.exec('UPDATE sessions SET expiresAt = 0')
  edit.close()
  await client.api(route, undefined, 401)
  await second.stop()
})

test('HTTPS cookie, запрет сторонних POST и HTML-форм, ограничение попыток входа', async t => {
  const { client } = await fixture(t)
  const { api, request } = client()
  assert.deepEqual(await api('/session'), { user: null, groups: [] })
  const demo = await request('/demo', post())
  assert.equal(demo.status, 200)
  const cookie = demo.headers.get('set-cookie')!
  for (const flag of ['__Host-dolya=', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) assert(cookie.includes(flag))
  assert.equal(demo.headers.get('cache-control'), 'no-store')
  assert.match(demo.headers.get('content-security-policy')!, /frame-ancestors 'none'/)
  await demo.json()
  for (const source of ['', 'https://untrusted.example']) {
    const attempt = await request('/logout', { ...post(), headers: { origin: source, 'content-type': 'application/json' } })
    assert.equal(attempt.status, 403)
  }
  const form = await request('/logout', { ...post(), headers: { origin, 'content-type': 'application/x-www-form-urlencoded' } })
  assert.equal(form.status, 415)
  assert((await api<Session>('/session')).user)
  for (let i = 0; i < 25; i++) await api('/login', {}, 400)
  await api('/login', {}, 429)
})
