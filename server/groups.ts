import { randomUUID } from 'node:crypto'
import type { Detail, Expense, ExpenseInput, Group, Member, Payment, Share, Transfer } from '../shared.js'
import { DAY, digest, token } from './auth.js'
import { ApiError, type Database } from './database.js'
import { calculateLedger, splitExpense } from './ledger.js'

export const MAX_MEMBERS = 100

function ensureRoom(db: Database, userId: number) {
  if (db.one<{ n: number }>('SELECT count(*) n FROM members WHERE userId = ?', userId)!.n >= 100) {
    throw new ApiError(409, 'Можно участвовать максимум в 100 группах.')
  }
}

export function createGroup(db: Database, ownerId: number, name: string): Group {
  ensureRoom(db, ownerId)
  const id = Number(db.run('INSERT INTO groups (name, ownerId) VALUES (?, ?)', name, ownerId).lastInsertRowid)
  db.run('INSERT INTO members (groupId, userId) VALUES (?, ?)', id, ownerId)
  return { id, name, ownerId }
}

export function groupFor(db: Database, userId: number, id: number): Group {
  const group = db.one<Group>(`
    SELECT g.id, g.name, g.ownerId FROM groups g JOIN members m ON g.id = m.groupId
    WHERE g.id = ? AND m.userId = ?
  `, id, userId)
  if (!group) throw new ApiError(404, 'Группа не найдена.')
  return group
}

export function invite(db: Database, group: Group, userId: number) {
  if (group.ownerId !== userId) throw new ApiError(403, 'Только создатель группы может выдать приглашение.')
  const secret = token()
  db.run('UPDATE groups SET inviteDigest = ?, inviteExpiry = ? WHERE id = ?', digest(secret), Date.now() + 7 * DAY, group.id)
  return { token: secret }
}

export function join(db: Database, userId: number, secret: string) {
  const group = db.one<Group>(
    'SELECT id, name, ownerId FROM groups WHERE inviteDigest = ? AND inviteExpiry > ?', digest(secret), Date.now()
  )
  if (!group) throw new ApiError(404, 'Приглашение недействительно. Попросите новую ссылку.')
  const members = listMembers(db, group.id)
  if (members.some(m => m.id === userId)) return group
  if (members.length >= MAX_MEMBERS) throw new ApiError(409, 'В группе уже 100 участников.')
  ensureRoom(db, userId)
  db.run('INSERT INTO members (groupId, userId) VALUES (?, ?)', group.id, userId)
  return group
}

function listMembers(db: Database, groupId: number) {
  return db.all<Member>(`
    SELECT u.id, u.name FROM members m JOIN users u ON u.id = m.userId
    WHERE m.groupId = ? ORDER BY u.id
  `, groupId)
}

export function detail(db: Database, group: Group): Detail {
  const members = listMembers(db, group.id)
  const expenses = db.all<Expense>(`
    SELECT e.id, e.title, e.category, e.amount, e.payerId, e.mode, o.createdAt, o.createdBy
    FROM expenses e JOIN operations o ON o.id = e.id
    WHERE e.groupId = ? ORDER BY e.id DESC
  `, group.id)
  const shares = db.all<Share & { expenseId: number }>(
    'SELECT expenseId, userId, amount FROM shares WHERE groupId = ? ORDER BY expenseId, userId', group.id
  )
  const byId = new Map<number, Expense>()
  for (const expense of expenses) {
    expense.shares = []
    byId.set(expense.id, expense)
  }
  for (const { expenseId, ...share } of shares) byId.get(expenseId)!.shares.push(share)
  const payments = db.all<Payment>(`
    SELECT p.id, o.createdBy AS fromId, p.toId, p.amount, o.createdAt
    FROM payments p JOIN operations o ON o.id = p.id
    WHERE p.groupId = ? ORDER BY p.id DESC
  `, group.id)
  const inviteActive = Boolean(db.one('SELECT 1 FROM groups WHERE id = ? AND inviteExpiry > ?', group.id, Date.now()))
  return { group, inviteActive, members, expenses, payments, ledger: calculateLedger(members, expenses, payments) }
}

// Called inside the same write transaction as the expense or payment.
// A retry returns the current state, even if the original debt is now closed.
function operation(db: Database, groupId: number, createdBy: number, input: (ExpenseInput | Transfer) & { requestId: string }, date: Date) {
  const payloadDigest = digest(JSON.stringify(input))
  const previous = db.one<{ payloadDigest: string }>(
    'SELECT payloadDigest FROM operations WHERE groupId = ? AND createdBy = ? AND requestId = ?',
    groupId, createdBy, input.requestId
  )
  if (previous) {
    if (previous.payloadDigest !== payloadDigest) throw new ApiError(409, 'Этот запрос уже выполнен с другими данными.')
    return null
  }
  if (db.one<{ n: number }>('SELECT count(*) n FROM operations WHERE groupId = ?', groupId)!.n >= 5000) {
    throw new ApiError(409, 'В группе уже 5 000 операций. Создайте новую группу.')
  }
  return Number(db.run(`
    INSERT INTO operations (groupId, createdBy, requestId, payloadDigest, createdAt) VALUES (?, ?, ?, ?, ?)
  `, groupId, createdBy, input.requestId, payloadDigest, date.toISOString()).lastInsertRowid)
}

export function addExpense(db: Database, group: Group, userId: number, input: ExpenseInput & { requestId: string }, date = new Date()) {
  const id = operation(db, group.id, userId, input, date)
  if (id === null) return
  const { payerId, participants, title, category, amount, manual } = input
  const memberIds = new Set(listMembers(db, group.id).map(m => m.id))
  if (!memberIds.has(payerId) || participants.some(p => !memberIds.has(p))) {
    throw new ApiError(400, 'Плательщик и участники расхода должны состоять в группе.')
  }
  let shares: Share[]
  try {
    shares = splitExpense(amount, participants, manual)
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : 'Проверьте доли расхода.')
  }
  db.run(`
    INSERT INTO expenses (id, groupId, title, category, amount, payerId, mode) VALUES (?, ?, ?, ?, ?, ?, ?)
  `, id, group.id, title, category, amount, payerId, manual ? 'manual' : 'equal')
  for (const share of shares) {
    db.run('INSERT INTO shares (groupId, expenseId, userId, amount) VALUES (?, ?, ?, ?)', group.id, id, share.userId, share.amount)
  }
}

export function addPayment(db: Database, group: Group, userId: number, input: Transfer & { requestId: string }) {
  if (input.fromId !== userId) throw new ApiError(403, 'Можно отметить только свой перевод.')
  const id = operation(db, group.id, userId, input, new Date())
  if (id === null) return
  const due = detail(db, group).ledger.transfers.find(t => t.fromId === userId && t.toId === input.toId)
  if (!due || input.amount > due.amount) {
    throw new ApiError(409, 'Проверьте сумму и получателя. Обновите страницу для актуальных расчётов.')
  }
  db.run('INSERT INTO payments (id, groupId, toId, amount) VALUES (?, ?, ?, ?)', id, group.id, input.toId, input.amount)
}

export function createDemo(db: Database) {
  const member = (name: string) => Number(db.run('INSERT INTO users (name) VALUES (?)', name).lastInsertRowid)
  const sasha = member('Саша')
  const petya = member('Петя')
  const dima = member('Дима')
  const group = createGroup(db, dima, 'Минск')
  db.run('INSERT INTO members (groupId, userId) VALUES (?, ?), (?, ?)', group.id, sasha, group.id, petya)
  const now = Date.now()
  addExpense(db, group, sasha, {
    requestId: randomUUID(), title: 'Ужин', category: 'Еда', amount: 600_000,
    payerId: sasha, participants: [sasha, dima]
  }, new Date(now - 2 * DAY))
  addExpense(db, group, petya, {
    requestId: randomUUID(), title: 'Билеты', category: 'Развлечения', amount: 600_000,
    payerId: petya, participants: [petya, sasha]
  }, new Date(now - DAY))
  addExpense(db, group, dima, {
    requestId: randomUUID(), title: 'Такси', category: 'Транспорт', amount: 150_000,
    payerId: dima, participants: [dima, petya],
    manual: [{ userId: dima, amount: 50_000 }, { userId: petya, amount: 100_000 }]
  }, new Date(now))
  return dima
}
