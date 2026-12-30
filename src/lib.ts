import type { Member, Session } from '../shared.js'

export const signedOut: Session = { user: null, groups: [] }

export class APIError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export async function api<T>(path: string, body?: object): Promise<T> {
  const result = await fetch((import.meta.env.VITE_API_PREFIX || '/api') + path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store' }).catch(() => { throw new Error('Проверьте подключение и повторите попытку.') })
  const data = await result.json().catch(() => null)
  if (!result.ok || !data) {
    throw new APIError(result.status, data?.error ?? 'Не удалось получить ответ сервера. Попробуйте ещё раз.')
  }
  return data
}

export const message = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить запрос.'

export function parseRubles(value: string) {
  const clean = value.trim().replace(/[ \u00a0\u202f]/g, '')
  if (!/^\d{1,13}([.,]\d{0,2})?$/.test(clean)) return 0
  const [rubles, kopecks = ''] = clean.split(/[.,]/)
  return Number(rubles) * 100 + Number(kopecks.padEnd(2, '0'))
}
export function rubles(amount: number) {
  const fraction = Math.abs(amount % 100)
  return Math.floor(Math.abs(amount) / 100) + (fraction ? ',' + String(fraction).padStart(2, '0') : '')
}
export function money(amount: number, sign = false) {
  const prefix = amount < 0 ? '−' : sign && amount > 0 ? '+' : ''
  return prefix + rubles(amount).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '\u00a0₽'
}
export function people(members: Member[], current: number) {
  return (id: number, label = true) => {
    const name = members.find(m => m.id === id)?.name ?? 'Участник'
    const duplicate = members.some(m => m.id !== id && m.name === name)
    return name + (duplicate ? ' №' + id : '') + (label && id === current ? ' (вы)' : '')
  }
}
export function plural(n: number, a: string, b: string, c: string) {
  return n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? a :
    [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? b : c)
}
