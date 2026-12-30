import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateLedger, splitExpense } from '../server/ledger.js'
import { categories, type Expense, type Member, type Transfer } from '../shared.js'

const friends = [{ id: 1, name: 'Саша' }, { id: 2, name: 'Петя' }, { id: 3, name: 'Дима' }]
const createdAt = '2026-01-01T12:00:00Z'
function expense(id: number, payerId: number, amount: number, participants: number[]): Expense {
  return {
    id, payerId, amount, shares: splitExpense(amount, participants), mode: 'equal',
    category: 'Еда', title: 'Ужин', createdAt, createdBy: payerId,
  }
}
function payment(transfer: Transfer, id = 1) {
  return { ...transfer, id, createdAt }
}

test('Минск: взаимозачёт, частичный и полный возврат без изменения расходов', () => {
  const expenses: Expense[] = [
    expense(1, 1, 600_000, [1, 3]),
    { ...expense(2, 2, 600_000, [1, 2]), title: 'Билеты', category: 'Развлечения' },
    {
      ...expense(3, 3, 150_000, [2, 3]), title: 'Такси', category: 'Транспорт', mode: 'manual',
      shares: splitExpense(150_000, [3, 2], [{ userId: 3, amount: 50_000 }, { userId: 2, amount: 100_000 }]),
    },
  ]
  const before = calculateLedger(friends, expenses, [])
  const transfer = { fromId: 3, toId: 2, amount: 200_000 }
  assert.equal(before.total, 1_350_000)
  assert.deepEqual(before.categories, [
    { category: 'Еда', amount: 600_000 },
    { category: 'Развлечения', amount: 600_000 },
    { category: 'Транспорт', amount: 150_000 },
  ])
  assert.deepEqual(before.balances, [
    { userId: 1, paid: 600_000, share: 600_000, sent: 0, received: 0, net: 0 },
    { userId: 2, paid: 600_000, share: 400_000, sent: 0, received: 0, net: 200_000 },
    { userId: 3, paid: 150_000, share: 350_000, sent: 0, received: 0, net: -200_000 },
  ])
  assert.deepEqual(before.transfers, [transfer])

  const partial = calculateLedger(friends, expenses, [payment({ ...transfer, amount: 199_999 })])
  assert.deepEqual(partial.transfers, [{ ...transfer, amount: 1 }])

  const after = calculateLedger(friends, expenses, [payment(transfer)])
  assert.deepEqual(after.transfers, [])
  assert.deepEqual(after.balances.map(b => [b.net, b.sent, b.received]), [[0, 0, 0], [0, 0, 200_000], [0, 200_000, 0]])
  assert.equal(after.total, before.total)
  assert.deepEqual(after.categories, before.categories)
})

test('Деление с остатком сохраняет каждую копейку независимо от порядка выбора', () => {
  const ids = [9, 2, 7]
  assert.deepEqual(splitExpense(100, ids), [
    { userId: 2, amount: 34 }, { userId: 7, amount: 33 }, { userId: 9, amount: 33 },
  ])
  assert.deepEqual(splitExpense(2, ids), [
    { userId: 2, amount: 1 }, { userId: 7, amount: 1 }, { userId: 9, amount: 0 },
  ])
  assert.deepEqual(splitExpense(100, ids), splitExpense(100, [2, 7, 9]))
  assert.deepEqual(ids, [9, 2, 7])
})

test('Проверка точности суммы, состава и положительности ручных долей', () => {
  for (const amount of [0, -1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => splitExpense(amount, [1]))
  }
  for (const ids of [[], [2, 2], [0], [-1], [3.5]]) assert.throws(() => splitExpense(100, ids))
  const share = (userId: number, amount: number) => ({ userId, amount })
  for (const values of [
    [], [share(1, 100)], [share(1, 50), share(1, 50)], [share(1, 50), share(3, 50)],
    [share(1, 0), share(2, 100)], [share(1, -1), share(2, 101)], [share(1, 49.5), share(2, 50.5)],
    [share(1, 50), share(2, 49)], [share(1, 50), share(2, 51)],
  ]) assert.throws(() => splitExpense(100, [1, 2], values))
})

test('При долгах 8, 6, 3 и требованиях 9, 8 точная пара экономит один перевод', () => {
  const group = [...friends, { id: 4, name: 'Лиза' }, { id: 5, name: 'Лена' }]
  const expenses = [expense(1, 4, 6, [2]), expense(2, 4, 3, [3]), expense(3, 5, 8, [1])]
  assert.deepEqual(calculateLedger(group, expenses, []).transfers, [
    { fromId: 1, toId: 5, amount: 8 },
    { fromId: 2, toId: 4, amount: 6 },
    { fromId: 3, toId: 4, amount: 3 },
  ])
})

test('Замкнутый круг долгов не требует переводов, одинаковые имена не объединяются', () => {
  const group = friends.map(({ id }) => ({ id, name: 'Саша' }))
  const expenses = [expense(1, 1, 100, [2]), expense(2, 2, 100, [3]), expense(3, 3, 100, [1])]
  const ledger = calculateLedger(group, expenses, [])
  assert.deepEqual(ledger.transfers, [])
  assert.deepEqual(ledger.balances.map(b => b.paid), [100, 100, 100])
  assert.equal(ledger.total, 300)
})

test('Нельзя незаметно потерять чужую долю или копейку в сохранённых расходах', () => {
  assert.throws(() => calculateLedger(friends, [expense(1, 1, 100, [4])], []), /не входит/)
  assert.throws(() => calculateLedger(friends, [{ ...expense(1, 1, 100, [2]), amount: 101 }], []), /долей/)
})

test('Суммарный долг крупнее отдельного расхода сохраняет точность до копейки', () => {
  const expenses = Array.from({ length: 4999 }, (_, i) => expense(i + 1, 1, 9_999_999_999, [2]))
  const debt = 49_989_999_995_001
  const transfer = { fromId: 2, toId: 1, amount: debt }
  assert.deepEqual(calculateLedger(friends, expenses, []).transfers, [transfer])
  const partial = calculateLedger(friends, expenses, [payment({ ...transfer, amount: debt - 1 }, 5000)])
  assert.deepEqual(partial.transfers, [{ ...transfer, amount: 1 }])
})

test('250 воспроизводимых групп: сохранение денег, не больше n−1 переводов и нули после расчёта', () => {
  let seed = 2026
  function random(limit: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(seed / 2 ** 32 * limit)
  }
  for (let run = 0; run < 250; run++) {
    const members: Member[] = Array.from({ length: 1 + random(20) }, (_, i) => ({ id: i + 1, name: String(i) }))
    const expenses = Array.from({ length: random(40) }, (_, i) => {
      const payer = 1 + random(members.length)
      const ids = members.filter(() => random(2)).map(m => m.id)
      const amount = 1 + random(9_999_999_999)
      const item = expense(i + 1, payer, amount, ids.length ? ids : [payer])
      item.category = categories[random(categories.length)]!
      assert.equal(item.shares.reduce((sum, s) => sum + s.amount, 0), amount)
      const amounts = item.shares.map(s => s.amount)
      assert.ok(Math.max(...amounts) - Math.min(...amounts) <= 1)
      return item
    })
    const { balances, transfers, total, categories: totals } = calculateLedger(members, expenses, [])
    assert.equal(total, expenses.reduce((sum, e) => sum + e.amount, 0))
    assert.equal(total, totals.reduce((sum, c) => sum + c.amount, 0))
    assert.equal(balances.reduce((sum, b) => sum + b.net, 0), 0)
    assert.ok(transfers.length < members.length)
    assert.deepEqual(calculateLedger([...members].reverse(), [...expenses].reverse(), []).transfers, transfers)
    for (const { fromId, toId, amount } of transfers) {
      assert.ok(Number.isSafeInteger(amount) && amount > 0)
      assert.ok(balances.some(b => b.userId === fromId && b.net < 0))
      assert.ok(balances.some(b => b.userId === toId && b.net > 0))
    }
    const settled = calculateLedger(members, expenses, transfers.map((t, i) => payment(t, i + 1)))
    assert.ok(settled.balances.every(b => b.net === 0))
    assert.equal(settled.total, total)
    assert.deepEqual(settled.transfers, [])
  }
})
