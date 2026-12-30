export const categories = ['Еда', 'Транспорт', 'Развлечения', 'Жильё', 'Покупки', 'Другое'] as const
export type Category = (typeof categories)[number]
export type Member = { id: number; name: string }
export type User = Member & { email: string | null; demo: boolean }
export type Group = { id: number; name: string; ownerId: number }
export type Session = { user: User | null; groups: Group[] }
export type Share = { userId: number; amount: number }
export type ExpenseInput = {
  title: string; category: Category; amount: number; payerId: number
  participants: number[]; manual?: Share[]
}
export type Expense = {
  id: number; title: string; category: Category; amount: number; payerId: number
  shares: Share[]; createdAt: string; createdBy: number; mode: 'equal' | 'manual'
}
export type Transfer = { fromId: number; toId: number; amount: number }
export type Payment = Transfer & { id: number; createdAt: string }
export type Balance = { userId: number; paid: number; share: number; sent: number; received: number; net: number }
export type Ledger = {
  total: number; categories: { category: Category; amount: number }[]
  balances: Balance[]; transfers: Transfer[]
}
export type Detail = {
  group: Group; inviteActive: boolean; members: Member[]; expenses: Expense[]; payments: Payment[]; ledger: Ledger
}
