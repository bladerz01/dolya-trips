import { useState, type FormEvent } from 'react'
import { ArrowRight, Info } from 'lucide-react'
import { categories, type Category, type Detail, type ExpenseInput, type Transfer } from '../shared.js'
import { splitExpense } from '../server/ledger.js'
import { message, money, parseRubles, people, rubles } from './lib.js'
import { CategoryIcon, ErrorText } from './ui.js'

type FormProps = {
  detail: Detail; userId: number; busy: boolean; error: string
  save: (path: string, values: (ExpenseInput | Transfer) & { requestId: string }) => void
}

export function ExpenseForm({ detail, userId, error, busy, save }: FormProps) {
  const { members } = detail
  const [requestId] = useState(() => crypto.randomUUID())
  const [value, setValue] = useState('')
  const [category, setCategory] = useState<Category>('Еда')
  const [selected, setSelected] = useState(members.map(m => m.id))
  const [manual, setManual] = useState(false)
  const [shares, setShares] = useState<Record<number, string>>({})
  const [warning, setWarning] = useState('')
  const name = people(members, userId)
  const amount = parseRubles(value)
  const amounts = selected.map(id => ({ userId: id, amount: parseRubles(shares[id] ?? '') }))
  const rest = amount - amounts.reduce((s, part) => s + part.amount, 0)
  const split = amount && selected.length ? splitExpense(amount, selected) : []
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setWarning('')
    const fields = new FormData(event.currentTarget)
    const title = String(fields.get('title')).trim()
    if (!title) return setWarning('Введите название расхода.')
    if (!amount || amount > 9_999_999_999) return setWarning('Введите сумму от 0,01 до 99 999 999,99 ₽, не более двух знаков после запятой.')
    const parts = manual ? amounts : undefined
    try { splitExpense(amount, selected, parts) } catch (err) { return setWarning(message(err)) }
    save('expenses', { requestId, title, amount, category, payerId: Number(fields.get('payer')),
      participants: selected, manual: parts })
  }
  return <form className="stack expense-form" onSubmit={submit} onChange={() => setWarning('')}>
    <div className="form-row">
      <label>Название<input placeholder="Например, ужин" name="title" required maxLength={80}/></label>
      <label>Сумма, ₽<input placeholder="0,00" inputMode="decimal" required maxLength={16}
        value={value} onChange={e => setValue(e.target.value)}/></label>
    </div>
    <fieldset>
      <legend>Категория</legend>
      <div className="choices">{categories.map(cat =>
        <button type="button" key={cat} aria-pressed={category === cat} onClick={() => setCategory(cat)}>
          <CategoryIcon category={cat}/>{cat}
        </button>)}</div>
    </fieldset>
    <label>Кто заплатил<select name="payer" defaultValue={userId}>
      {members.map(m => <option value={m.id} key={m.id}>{name(m.id)}</option>)}
    </select></label>
    <fieldset>
      <legend>Как разделить</legend>
      <div className="tabs">{['Поровну', 'Вручную'].map((label, i) =>
        <button type="button" key={label} aria-pressed={manual === !!i} onClick={() => { setManual(!!i); setWarning('') }}>{label}</button>)}
      </div>
      <div className="division">
        {members.map(m => {
          const checked = selected.includes(m.id)
          return <div className="row" key={m.id}>
            <label className="check"><input type="checkbox" checked={checked} onChange={() =>
              setSelected(checked ? selected.filter(id => id !== m.id) : [...selected, m.id])}/>{name(m.id)}</label>
            {checked && (manual ? <input className="part" inputMode="decimal" aria-label={'Доля ' + name(m.id)}
              value={shares[m.id] ?? ''} maxLength={16} placeholder="0,00 ₽"
              onChange={e => setShares({ ...shares, [m.id]: e.target.value })}/> :
              <span className="num">{money(split.find(s => s.userId === m.id)?.amount ?? 0)}</span>)}
          </div>
        })}
      </div>
      {manual && <small className={rest < 0 ? 'negative' : rest === 0 && amount ? 'positive' : ''}>
        {rest < 0 ? 'Превышение на ' + money(-rest) : rest > 0 ? 'Осталось распределить ' + money(rest) : amount ? 'Суммы совпадают' : 'Укажите доли в рублях'}
      </small>}
    </fieldset>
    <ErrorText error={warning || error}/>
    <button disabled={busy} className="primary">{busy ? 'Сохраняем…' : 'Сохранить'}</button>
  </form>
}

export function PaymentForm({ detail, userId, error, busy, save, transfer }: FormProps & { transfer: Transfer }) {
  const name = people(detail.members, userId)
  const [requestId] = useState(() => crypto.randomUUID())
  const [value, setValue] = useState(rubles(transfer.amount))
  const amount = parseRubles(value)
  const valid = amount > 0 && amount <= transfer.amount
  return <form className="stack" onSubmit={e => {
    e.preventDefault()
    if (valid) save('payments', { ...transfer, amount, requestId })
  }}>
    <div className="route"><strong>{name(userId)}</strong><ArrowRight/><strong>{name(transfer.toId)}</strong></div>
    <label>Сумма перевода, ₽<input inputMode="decimal" value={value} onChange={e => setValue(e.target.value)}
      required maxLength={20}/></label>
    <small className={!valid ? 'negative' : ''}>Можно вернуть часть долга или всю сумму до {money(transfer.amount)}.</small>
    <p className="notice"><Info/>Подтвердите, только если уже передали деньги. Доля запишет возврат в историю. Деньги со счёта не спишутся.</p>
    <ErrorText error={error}/>
    <button className="primary" disabled={busy || !valid}>{busy ? 'Сохраняем…' : 'Подтвердить'}</button>
  </form>
}
