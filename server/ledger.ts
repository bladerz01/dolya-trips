import type { Balance, Category, Expense, Ledger, Member, Payment, Share, Transfer } from '../shared.js'

/** All amounts, including individual shares and rounding remainders, are integer kopecks. */
export function splitExpense(amount: number, participants: readonly number[], manual?: readonly Share[]): Share[] {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error('Укажите положительную сумму в целых копейках.')
  }
  if (!participants.length) throw new Error('Выберите хотя бы одного участника.')
  if (participants.some(id => !Number.isSafeInteger(id) || id <= 0)
      || new Set(participants).size !== participants.length) {
    throw new Error('Проверьте список участников. Повторы недопустимы.')
  }

  const ids = [...participants].sort((a, b) => a - b)
  if (manual === undefined) {
    // Stable IDs make distribution of leftover kopecks independent of checkbox order.
    const base = Math.floor(amount / ids.length)
    const extra = amount % ids.length
    return ids.map((userId, i) => ({ userId, amount: base + (i < extra ? 1 : 0) }))
  }

  const shares = [...manual].sort((a, b) => a.userId - b.userId)
  if (shares.length !== ids.length || shares.some((s, i) => s.userId !== ids[i])) {
    throw new Error('Укажите одну долю для каждого выбранного участника.')
  }
  if (shares.some(s => !Number.isSafeInteger(s.amount) || s.amount <= 0)) {
    throw new Error('Каждая доля должна быть больше нуля и указана в целых копейках.')
  }
  if (shares.reduce((sum, s) => sum + s.amount, 0) !== amount) {
    throw new Error('Сумма долей должна совпадать с суммой расхода.')
  }
  return shares.map(({ userId, amount }) => ({ userId, amount }))
}

function largest(shares: Share[]) {
  let best: Share | undefined
  for (const share of shares) {
    if (share.amount > (best?.amount ?? 0)) best = share
  }
  return best
}

function settle(balances: Balance[]): Transfer[] {
  const ordered = [...balances].sort((a, b) => a.userId - b.userId)
  const debts = ordered.filter(b => b.net < 0).map(b => ({ userId: b.userId, amount: -b.net }))
  const credits = ordered.filter(b => b.net > 0).map(b => ({ userId: b.userId, amount: b.net }))
  const transfers: Transfer[] = []

  // Each step clears at least one balance. With at most 100 members, a linear
  // scan at each step is cheap and lets us close exact pairs first.
  for (;;) {
    const maxDebt = largest(debts)
    const maxCredit = largest(credits)
    if (!maxDebt && !maxCredit) return transfers
    if (!maxDebt || !maxCredit) throw new Error('Сумма балансов группы не равна нулю.')

    const byAmount = new Map<number, Share>()
    for (const credit of credits) {
      if (credit.amount > 0 && !byAmount.has(credit.amount)) byAmount.set(credit.amount, credit)
    }
    const debtor = debts.find(d => byAmount.has(d.amount)) ?? maxDebt
    const creditor = byAmount.get(debtor.amount) ?? maxCredit
    const amount = Math.min(debtor.amount, creditor.amount)
    transfers.push({ fromId: debtor.userId, toId: creditor.userId, amount })
    debtor.amount -= amount
    creditor.amount -= amount
  }
}

export function calculateLedger(
  members: readonly Member[], expenses: readonly Expense[], payments: readonly Payment[],
): Ledger {
  const byUser = new Map<number, Balance>()
  for (const { id } of members) {
    byUser.set(id, { userId: id, paid: 0, share: 0, sent: 0, received: 0, net: 0 })
  }
  function balance(userId: number) {
    const row = byUser.get(userId)
    if (!row) throw new Error('Участник операции не входит в группу.')
    return row
  }

  let total = 0
  const amounts = new Map<Category, number>()
  for (const { payerId, amount, category, shares } of expenses) {
    total += amount
    amounts.set(category, (amounts.get(category) ?? 0) + amount)
    balance(payerId).paid += amount
    let allocated = 0
    for (const share of shares) {
      allocated += share.amount
      balance(share.userId).share += share.amount
    }
    if (allocated !== amount) throw new Error('Сумма долей не совпадает с суммой расхода.')
  }
  for (const { fromId, toId, amount } of payments) {
    balance(fromId).sent += amount
    balance(toId).received += amount
  }

  const balances = [...byUser.values()]
  for (const row of balances) row.net = row.paid - row.share + row.sent - row.received
  const categories = [...amounts].map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category, 'ru'))
  return { total, categories, balances, transfers: settle(balances) }
}
